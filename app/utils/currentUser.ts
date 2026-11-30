'use client';

export type ConsentAgent = {
  nomAgentFonarev: string;
  fonctionAgentFonarev?: string;
};

function profileName(user: Record<string, unknown>): string | null {
  const direct = user.fullName ?? user.nomComplet ?? user.nom_complet ?? user.name;
  if (typeof direct === 'string' && direct.trim()) return direct.trim();

  const fullName = [user.prenom ?? user.firstName ?? user.firstname, user.nom ?? user.lastName ?? user.lastname]
    .filter((part): part is string => typeof part === 'string' && !!part.trim())
    .map(part => part.trim()).join(' ');
  const username = user.username ?? user.userName ?? user.email;
  return fullName || (typeof username === 'string' && username.trim()) || null;
}

// After an offline login, usr may still hold the last online user's profile.
export function getConnectedConsentAgent(): ConsentAgent | undefined {
  if (typeof window === 'undefined') return;
  try {
    const session = JSON.parse(localStorage.getItem('repaluc_auth') || 'null');
    const login = typeof session?.username === 'string' ? session.username.trim() : '';
    if (!login && !localStorage.getItem('token')?.trim()) return;
    const user = JSON.parse(localStorage.getItem('usr') || 'null');
    const sameAccount = [user?.username, user?.userName, user?.email].some(
      value => typeof value === 'string' && value.trim().toLowerCase() === login.toLowerCase()
    );
    if (login && !sameAccount) return { nomAgentFonarev: login };
    const name = user && profileName(user);
    if (!name) return;
    const role = user.fonction?.fonction ?? user.fonction?.libelle ?? user.fonction;
    return {
      nomAgentFonarev: name,
      ...(typeof role === 'string' && role.trim() ? { fonctionAgentFonarev: role.trim() } : {}),
    };
  } catch {
    return;
  }
}

export const getConnectedAgentFunction = (): string | null => {
  if (typeof window === 'undefined') return null;
  try {
    const user = JSON.parse(localStorage.getItem('usr') || 'null');
    const value = user?.fonction?.fonction;
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
};

export const getConnectedAgentFullName = (): string | null => {
  if (typeof window === 'undefined') return null;

  try {
    const raw = localStorage.getItem('usr');
    if (!raw) {
      const authRaw = localStorage.getItem('repaluc_auth');
      if (!authRaw) return null;

      const auth = JSON.parse(authRaw);
      const username = auth?.username;
      return typeof username === 'string' && username.trim().length > 0
        ? username.trim()
        : null;
    }

    const user = JSON.parse(raw);
    if (!user || typeof user !== 'object') return null;

    return profileName(user);
  } catch {
    return null;
  }
};
