import { appParams } from '@/lib/app-params';
import { getCandidateBasePath } from '@/lib/candidateSlug';
import { supabase, isSupabaseConfigured } from '@/lib/supabaseClient';
import { compressVideoIfNeeded, AUTO_COMPRESS_THRESHOLD_BYTES } from '@/lib/videoCompress';
import {
  LOCAL_SEED_VERSION,
  INITIAL_JOBS,
  INITIAL_APPLICATIONS,
  INITIAL_CANDIDATE_PROFILES,
  INITIAL_EMPLOYER_PROFILE,
  DEFAULT_CANDIDATE_VIDEO,
  DEFAULT_CANDIDATE_CV,
} from '@/lib/localDemoData';

const { appId } = appParams;

// Local storage helpers
function getStore(key, defaultValue) {
  try {
    const item = localStorage.getItem(`recruvate_${key}`);
    return item ? JSON.parse(item) : defaultValue;
  } catch {
    return defaultValue;
  }
}

function setStore(key, value) {
  try {
    localStorage.setItem(`recruvate_${key}`, JSON.stringify(value));
  } catch {}
}

// In-memory / localStorage entity helper
function createEntityStore(name, initialData = []) {
  const existing = getStore(name, null);
  if (existing === null) {
    setStore(name, initialData);
  } else if (name === "Application" && existing.length < initialData.length) {
    // Automatically merge newly added seed applications so users see all candidates immediately
    const existingIds = new Set(existing.map((item) => item.id));
    const toAdd = initialData.filter((item) => !existingIds.has(item.id));
    if (toAdd.length > 0) {
      const merged = [...existing, ...toAdd];
      setStore(name, merged);
    }
  } else if (name === "Job" && existing.length < initialData.length) {
    const existingIds = new Set(existing.map((item) => item.id));
    const toAdd = initialData.filter((item) => !existingIds.has(item.id));
    if (toAdd.length > 0) {
      const merged = [...existing, ...toAdd];
      setStore(name, merged);
    }
  }

  return {
    async filter(criteria = {}, options = {}) {
      let items = getStore(name, initialData) || [];
      items = items.filter((item) => {
        for (const [k, v] of Object.entries(criteria)) {
          if (item[k] !== v) return false;
        }
        return true;
      });

      if (options.sort) {
        const desc = options.sort.startsWith("-");
        const key = desc ? options.sort.slice(1) : options.sort;
        items.sort((a, b) => {
          if (desc) return (b[key] || 0) > (a[key] || 0) ? 1 : -1;
          return (a[key] || 0) > (b[key] || 0) ? 1 : -1;
        });
      }

      if (options.limit) {
        items = items.slice(0, options.limit);
      }

      return name === "Job" ? { items } : items;
    },

    async create(data) {
      const items = getStore(name, initialData) || [];
      const user = getStore("current_user", null);
      const newItem = {
        id: `${name.toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        created_date: new Date().toISOString(),
        created_by_id: user?.id || "demo-user-id",
        ...data,
      };
      items.unshift(newItem);
      setStore(name, items);
      return newItem;
    },

    async update(id, patch) {
      const items = getStore(name, initialData) || [];
      const index = items.findIndex((it) => it.id === id);
      if (index === -1) {
        const newItem = { id, ...patch };
        items.unshift(newItem);
        setStore(name, items);
        return newItem;
      }
      items[index] = { ...items[index], ...patch, updated_date: new Date().toISOString() };
      setStore(name, items);
      return items[index];
    },

    async delete(id) {
      const items = getStore(name, initialData) || [];
      const filtered = items.filter((it) => it.id !== id);
      setStore(name, filtered);
      return true;
    },

    async bulkUpdate(patches = []) {
      for (const patch of patches) {
        if (patch.id) await this.update(patch.id, patch);
      }
      return true;
    }
  };
}

// Refresh cached offline demo stores whenever local seed media changes
if (!isSupabaseConfigured) {
  try {
    const prevVersion = localStorage.getItem("recruvate_seed_version");
    if (prevVersion !== LOCAL_SEED_VERSION) {
      setStore("Job", INITIAL_JOBS);
      setStore("Application", INITIAL_APPLICATIONS);
      setStore("CandidateProfile", INITIAL_CANDIDATE_PROFILES);
      setStore("EmployerProfile", [INITIAL_EMPLOYER_PROFILE]);
      localStorage.setItem("recruvate_seed_version", LOCAL_SEED_VERSION);
    }
  } catch {}
}

const mockEntities = {
  Job: createEntityStore("Job", INITIAL_JOBS),
  CandidateProfile: createEntityStore("CandidateProfile", INITIAL_CANDIDATE_PROFILES),
  EmployerProfile: createEntityStore("EmployerProfile", [INITIAL_EMPLOYER_PROFILE]),
  Application: createEntityStore("Application", INITIAL_APPLICATIONS),
  SavedJob: createEntityStore("SavedJob", []),
  Notification: createEntityStore("Notification", []),
};

// Deterministic full-string hash for collision-free local user IDs
function hashIdentifier(value) {
  let h = 0x811c9dc5;
  const str = String(value || "").trim().toLowerCase();
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36) + "-" + String(100000 + ((h >>> 0) % 900000));
}

// Mock authentication with role switching
const mockAuth = {
  async me() {
    const user = getStore("current_user", null);
    if (!user) {
      const err = new Error("Unauthenticated");
      err.status = 401;
      throw err;
    }
    return user;
  },

  async loginViaEmailPassword(email, password, role = "candidate") {
    const normalizedEmail = email.trim().toLowerCase();
    const matchedProfile = INITIAL_CANDIDATE_PROFILES.find(
      (p) => String(p.email || "").toLowerCase() === normalizedEmail
    );
    const isEmp = !matchedProfile && (role === "employer" || normalizedEmail.includes("hr") || normalizedEmail.includes("employer") || normalizedEmail.includes("recruvate.in"));
    const uid = matchedProfile ? matchedProfile.created_by_id : "usr-" + hashIdentifier(normalizedEmail);
    const user = {
      id: uid,
      numeric_id: matchedProfile?.numeric_id || uid.split("-").pop(),
      email: email.trim(),
      full_name: matchedProfile?.full_name || (isEmp ? "Priya Sharma (HR)" : email.split("@")[0].replace(/[._]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())),
      company_name: isEmp ? "Recruvate Pan India" : "",
      role: isEmp ? "employer" : "candidate"
    };
    setStore("current_user", user);
    localStorage.setItem("base44_access_token", "demo-token-" + user.id);
    return { access_token: "demo-token-" + user.id, user };
  },

  async register({ email, password, role = "candidate", company_name = "" }) {
    const normalizedEmail = email.trim().toLowerCase();
    const uid = "usr-" + hashIdentifier(normalizedEmail);
    const user = {
      id: uid,
      numeric_id: uid.split("-").pop(),
      email: email.trim(),
      full_name: email.split("@")[0].replace(/[._]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
      company_name: company_name || (role === "employer" ? "My Organisation" : ""),
      role: role || "candidate"
    };
    setStore("current_user", user);
    localStorage.setItem("base44_access_token", "demo-token-" + user.id);
    return { access_token: "demo-token-" + user.id, user };
  },

  async loginAsDemoEmployer() {
    const user = {
      id: "usr-emp-priya",
      email: "priya.sharma@recruvate.in",
      full_name: "Priya Sharma",
      company_name: "Recruvate Pan India",
      role: "employer"
    };
    setStore("current_user", user);
    localStorage.setItem("base44_access_token", "demo-token-" + user.id);
    return { access_token: "demo-token-" + user.id, user };
  },

  async loginAsDemoCandidate() {
    const user = {
      id: "usr-cand-rahul",
      email: "rahul.sharma@gmail.com",
      full_name: "Rahul Sharma",
      role: "candidate"
    };
    setStore("current_user", user);
    localStorage.setItem("base44_access_token", "demo-token-" + user.id);
    return { access_token: "demo-token-" + user.id, user };
  },

  async switchRole(targetRole) {
    const user = getStore("current_user", null);
    if (!user) return null;
    const updated = {
      ...user,
      role: targetRole,
      company_name: targetRole === "employer" ? (user.company_name || "Recruvate Partner") : ""
    };
    setStore("current_user", updated);
    return updated;
  },

  async resendOtp(email) {
    return { success: true };
  },

  async sendPhoneOtp(phone) {
    return { success: true, mode: "sms" };
  },

  async verifyPhoneOtp({ phone, otpCode }) {
    const user = getStore("current_user", null);
    return { access_token: user ? "demo-token-" + user.id : "", user };
  },

  async verifyOtp({ email, otpCode }) {
    const user = getStore("current_user", null) || {
      id: "usr-" + Date.now(),
      email,
      full_name: email.split("@")[0],
      role: "candidate"
    };
    setStore("current_user", user);
    localStorage.setItem("base44_access_token", "demo-token-" + user.id);
    return { access_token: "demo-token-" + user.id, user };
  },

  async loginWithProvider(provider, returnTo) {
    const user = {
      id: "usr-google-" + Date.now(),
      email: "google.candidate@recruvate.com",
      full_name: "Google Candidate",
      role: "candidate"
    };
    setStore("current_user", user);
    localStorage.setItem("base44_access_token", "demo-token-" + user.id);
    window.location.href = returnTo && returnTo !== "/" ? returnTo : getCandidateBasePath(user);
  },

  logout(redirectUrl) {
    localStorage.removeItem("recruvate_current_user");
    localStorage.removeItem("base44_access_token");
    localStorage.removeItem("token");
    if (redirectUrl) {
      window.location.href = redirectUrl;
    } else {
      window.location.href = "/landing";
    }
  },

  redirectToLogin(redirectUrl) {
    window.location.href = "/login" + (redirectUrl ? `?return_to=${encodeURIComponent(redirectUrl)}` : "");
  },

  setToken(token) {
    if (token) localStorage.setItem("base44_access_token", token);
  },

  async resetPasswordRequest(email) {
    return { success: true };
  },

  async resetPassword({ resetToken, newPassword }) {
    return { success: true };
  }
};

const TABLE_MAP = {
  Job: "jobs",
  CandidateProfile: "candidate_profiles",
  EmployerProfile: "employer_profiles",
  Application: "applications",
  SavedJob: "saved_jobs",
  Notification: "notifications",
};

function mapSupabaseUser(sbUser) {
  if (!sbUser) return null;
  const meta = sbUser.user_metadata || {};
  const email = sbUser.email || "";
  const isEmp =
    meta.role === "employer" ||
    email.toLowerCase().includes("hr") ||
    email.toLowerCase().includes("employer") ||
    email.toLowerCase().includes("recruvate.in");

  return {
    id: sbUser.id,
    numeric_id: meta.numeric_id || hashIdentifier(sbUser.id || email).split("-").pop(),
    email,
    full_name:
      meta.full_name ||
      meta.name ||
      (email ? email.split("@")[0].replace(/[._]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "User"),
    company_name: meta.company_name || (isEmp ? "Recruvate Pan India" : ""),
    role: meta.role || (isEmp ? "employer" : "candidate"),
    is_anonymous: Boolean(sbUser.is_anonymous),
  };
}

function createSupabaseEntityStore(entityName) {
  const table = TABLE_MAP[entityName] || `${entityName.toLowerCase()}s`;

  return {
    async filter(criteria = {}, options = {}) {
      let query = supabase.from(table).select("*");
      for (const [k, v] of Object.entries(criteria)) {
        if (v !== undefined && v !== null) {
          query = query.eq(k, v);
        }
      }
      if (options.sort) {
        const desc = options.sort.startsWith("-");
        const key = desc ? options.sort.slice(1) : options.sort;
        query = query.order(key, { ascending: !desc });
      } else {
        query = query.order("created_date", { ascending: false });
      }
      if (options.limit) {
        query = query.limit(options.limit);
      }

      const { data, error } = await query;
      if (error) throw new Error(error.message);
      const uniqueRows = [];
      const seenIds = new Set();
      for (const row of data || []) {
        if (!row?.id || !seenIds.has(row.id)) {
          if (row?.id) seenIds.add(row.id);
          uniqueRows.push(row);
        }
      }
      return entityName === "Job" ? { items: uniqueRows } : uniqueRows;
    },

    async create(data) {
      let uid = data?.created_by_id || null;
      if (!uid) {
        const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
        uid = sessionData?.session?.user?.id || null;
      }
      if (!uid) {
        const { data: userData } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
        uid = userData?.user?.id || null;
      }
      const payload = {
        id: data?.id || `${entityName.toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        created_date: new Date().toISOString(),
        ...(uid ? { created_by_id: uid } : {}),
        ...data,
      };
      const { data: created, error } = await supabase.from(table).insert([payload]).select().single();
      if (error) throw new Error(error.message);
      return created;
    },

    async update(id, patch) {
      const { data: updated, error } = await supabase
        .from(table)
        .update({ ...patch, updated_date: new Date().toISOString() })
        .eq("id", id)
        .select()
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!updated) {
        throw new Error(`Permission denied or record not found when updating ${entityName}`);
      }
      return updated;
    },

    async delete(id) {
      const { data: deleted, error } = await supabase
        .from(table)
        .delete()
        .eq("id", id)
        .select();
      if (error) throw new Error(error.message);
      if (!deleted || deleted.length === 0) {
        throw new Error(`Permission denied or record not found when deleting ${entityName}`);
      }
      return true;
    },

    async bulkUpdate(patches = []) {
      for (const patch of patches) {
        if (patch.id) {
          const { id, ...rest } = patch;
          await this.update(id, rest);
        }
      }
      return true;
    },
  };
}

const supabaseAuth = {
  async me() {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data?.user) {
      const err = new Error("Unauthenticated");
      err.status = 401;
      throw err;
    }
    return mapSupabaseUser(data.user);
  },

  async loginViaEmailPassword(email, password, role = "candidate") {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) throw new Error(error.message);
    const mapped = mapSupabaseUser(data.user);
    return { access_token: data.session?.access_token || "", user: mapped };
  },

  async register({ email, password, role = "candidate", company_name = "" }) {
    const cleanEmail = email.trim();
    const numericId = hashIdentifier(cleanEmail).split("-").pop();
    const defaultName = cleanEmail
      .split("@")[0]
      .replace(/[._]/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());

    const { data, error } = await supabase.auth.signUp({
      email: cleanEmail,
      password,
      options: {
        data: {
          role: role || "candidate",
          company_name: company_name || (role === "employer" ? "My Organisation" : ""),
          full_name: defaultName,
          numeric_id: numericId,
        },
      },
    });
    if (error) throw new Error(error.message);
    const mapped = mapSupabaseUser(data.user);
    return { access_token: data.session?.access_token || "", user: mapped };
  },

  async loginAsDemoEmployer() {
    const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
    if (sessionData?.session?.user) {
      const { data: updated } = await supabase.auth.updateUser({
        data: {
          role: "employer",
          company_name: sessionData.session.user.user_metadata?.company_name || "Recruvate Pan India",
          full_name: sessionData.session.user.user_metadata?.full_name || "Priya Sharma",
        },
      });
      await supabase.auth.refreshSession().catch(() => {});
      const mapped = mapSupabaseUser(updated?.user || sessionData.session.user);
      return { access_token: sessionData.session.access_token || "", user: mapped };
    }

    if (typeof supabase.auth.signInAnonymously === "function") {
      const { data, error } = await supabase.auth.signInAnonymously({
        options: {
          data: {
            role: "employer",
            full_name: "Priya Sharma",
            company_name: "Recruvate Pan India",
          },
        },
      });
      if (!error && data?.user) {
        const mapped = mapSupabaseUser(data.user);
        return { access_token: data.session?.access_token || "", user: mapped };
      }
    }

    return mockAuth.loginAsDemoEmployer();
  },

  async loginAsDemoCandidate() {
    return mockAuth.loginAsDemoCandidate();
  },

  async switchRole(targetRole) {
    const { data, error } = await supabase.auth.updateUser({
      data: { role: targetRole },
    });
    if (error) throw new Error(error.message);
    return mapSupabaseUser(data.user);
  },

  async resendOtp(email, isSignup = false) {
    if (isSignup) {
      const { error } = await supabase.auth.resend({
        type: "signup",
        email: email.trim(),
      });
      if (!error) return { success: true };
    }
    const { error } = await supabase.auth.signInWithOtp({ email: email.trim() });
    if (error) throw new Error(error.message);
    return { success: true };
  },

  async verifyOtp({ email, otpCode }) {
    let res = await supabase.auth.verifyOtp({
      email: email.trim(),
      token: otpCode.trim(),
      type: "email",
    });
    if (res.error) {
      res = await supabase.auth.verifyOtp({
        email: email.trim(),
        token: otpCode.trim(),
        type: "signup",
      });
    }
    if (res.error) throw new Error(res.error.message);
    const mapped = mapSupabaseUser(res.data?.user);
    return { access_token: res.data?.session?.access_token || "", user: mapped };
  },

  async sendPhoneOtp(phone) {
    const cleanPhone = String(phone || "").trim();
    const { data: sessionData } = await supabase.auth.getSession();
    if (sessionData?.session) {
      const { error } = await supabase.auth.updateUser({ phone: cleanPhone });
      if (error) throw new Error(error.message);
      return { success: true, mode: "phone_change" };
    }
    const { error } = await supabase.auth.signInWithOtp({ phone: cleanPhone });
    if (error) throw new Error(error.message);
    return { success: true, mode: "sms" };
  },

  async verifyPhoneOtp({ phone, otpCode, mode = "phone_change" }) {
    const cleanPhone = String(phone || "").trim();
    let res = await supabase.auth.verifyOtp({
      phone: cleanPhone,
      token: otpCode.trim(),
      type: mode,
    });
    if (res.error && mode === "phone_change") {
      res = await supabase.auth.verifyOtp({
        phone: cleanPhone,
        token: otpCode.trim(),
        type: "sms",
      });
    }
    if (res.error) throw new Error(res.error.message);
    const mapped = mapSupabaseUser(res.data?.user);
    return { access_token: res.data?.session?.access_token || "", user: mapped };
  },

  async loginWithProvider(provider, returnTo) {
    const target = returnTo && returnTo !== "/" ? returnTo : "/profile";
    try {
      sessionStorage.setItem("recruvate_oauth_return", target);
    } catch {}
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: {
        redirectTo: `${window.location.origin}${target}`,
      },
    });
    if (error) throw new Error(error.message);
  },

  async logout(redirectUrl) {
    await supabase.auth.signOut().catch(() => {});
    localStorage.removeItem("recruvate_current_user");
    localStorage.removeItem("base44_access_token");
    localStorage.removeItem("token");
    window.location.href = redirectUrl || "/landing";
  },

  redirectToLogin(redirectUrl) {
    window.location.href = "/login" + (redirectUrl ? `?return_to=${encodeURIComponent(redirectUrl)}` : "");
  },

  setToken(token) {
    if (token) localStorage.setItem("base44_access_token", token);
  },

  async resetPasswordRequest(email) {
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    if (error) throw new Error(error.message);
    return { success: true };
  },

  async resetPassword({ newPassword }) {
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) throw new Error(error.message);
    return { success: true };
  },
};

const mockIntegrations = {
  Core: {
    async UploadPrivateFile({ file }) {
      const isVideo =
        file?.type?.startsWith("video/") || /\.(mp4|webm|mov|m4v)$/i.test(file?.name || "");
      try {
        const url = URL.createObjectURL(file);
        return { file_uri: url, file_name: file.name };
      } catch {
        return {
          file_uri: isVideo ? DEFAULT_CANDIDATE_VIDEO : DEFAULT_CANDIDATE_CV,
          file_name: file?.name || (isVideo ? "aditya.mp4" : "aditya.pdf"),
        };
      }
    }
  }
};

const supabaseIntegrations = {
  Core: {
    async UploadPrivateFile({ file, bucket: explicitBucket, durationSeconds, onProgress }) {
      if (!file) throw new Error("No file selected");
      const isVideo =
        file.type?.startsWith("video/") || /\.(mp4|webm|mov|m4v)$/i.test(file.name || "");
      const bucket = explicitBucket || (isVideo ? "videos" : "resumes");

      let uploadFile = file;
      if (isVideo && uploadFile.size > AUTO_COMPRESS_THRESHOLD_BYTES) {
        uploadFile = await compressVideoIfNeeded(uploadFile, {
          durationSeconds,
          onProgress,
        });
      }

      const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      let uid = sessionData?.session?.user?.id || null;
      if (!uid) {
        const { data: userData } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
        uid = userData?.user?.id || null;
      }
      if (!uid) {
        throw new Error("Authentication required: please sign in at /login first before uploading files.");
      }

      const safeName = (uploadFile.name || (isVideo ? "video.mp4" : "resume.pdf")).replace(/[^a-zA-Z0-9._-]/g, "_");
      const filePath = `${uid}/${Date.now()}-${safeName}`;

      const { error: uploadError } = await supabase.storage
        .from(bucket)
        .upload(filePath, uploadFile, {
          cacheControl: "3600",
          upsert: false,
          contentType: uploadFile.type || (isVideo ? "video/mp4" : "application/pdf"),
        });

      if (uploadError) throw new Error(uploadError.message);

      if (bucket === "videos") {
        const { data } = supabase.storage.from(bucket).getPublicUrl(filePath);
        return { file_uri: data.publicUrl, file_name: uploadFile.name, storage_path: filePath };
      }

      // Resumes stay in a private bucket and resolve via time-limited signed URLs (7 days)
      const { data: signedData, error: signError } = await supabase.storage
        .from(bucket)
        .createSignedUrl(filePath, 60 * 60 * 24 * 7);

      if (signError || !signedData?.signedUrl) {
        throw new Error(signError?.message || "Failed to generate signed URL for CV");
      }

      return { file_uri: signedData.signedUrl, file_name: uploadFile.name, storage_path: filePath };
    },
  },
};

const mockApp = {
  async getPublicSettings() {
    return {
      id: appId || "recruvate-local",
      public_settings: {
        app_name: "HR's Universe",
        auth_providers: ["google", "email"]
      }
    };
  }
};

const supabaseEntitiesCache = {};

// Unified Backend Client: uses Supabase when configured, with seamless local demo fallback
export const base44 = {
  app: {
    async getPublicSettings() {
      return mockApp.getPublicSettings();
    }
  },

  auth: new Proxy(mockAuth, {
    get(target, prop) {
      if (isSupabaseConfigured && typeof supabaseAuth[prop] === "function") {
        return supabaseAuth[prop];
      }
      return target[prop];
    }
  }),

  entities: new Proxy(mockEntities, {
    get(target, entityName) {
      if (isSupabaseConfigured) {
        if (!supabaseEntitiesCache[entityName]) {
          supabaseEntitiesCache[entityName] = createSupabaseEntityStore(entityName);
        }
        return supabaseEntitiesCache[entityName];
      }
      if (!target[entityName]) {
        target[entityName] = createEntityStore(entityName, []);
      }
      return target[entityName];
    }
  }),

  integrations: isSupabaseConfigured ? supabaseIntegrations : mockIntegrations,

  resetDemoData() {
    setStore("Application", INITIAL_APPLICATIONS);
    setStore("Job", INITIAL_JOBS);
    setStore("EmployerProfile", [INITIAL_EMPLOYER_PROFILE]);
    return true;
  },
  INITIAL_APPLICATIONS,
  INITIAL_JOBS
};
