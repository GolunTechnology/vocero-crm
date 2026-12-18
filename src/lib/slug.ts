/**
 * Slugs limpios para acceder a la ficha de cada miembro o doctor
 * (`/doctores/dr-jesus`, `/doctores/dra-maria`, etc.).
 */

export function slugifyProfile(text: string): string {
  const normalized = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return normalized || "perfil";
}

export function memberProfileSlug(
  member: { id: string; name: string },
  allMembers: ReadonlyArray<{ id: string; name: string }>
): string {
  const base = slugifyProfile(member.name);
  const duplicates = allMembers.filter(
    (other) => slugifyProfile(other.name) === base
  );
  if (duplicates.length <= 1) return base;
  return `${base}-${member.id.slice(-4).toLowerCase()}`;
}

export function resolveMemberBySlug<T extends { id: string; name: string }>(
  slugOrId: string,
  members: ReadonlyArray<T>
): T | null {
  const decoded = decodeURIComponent(slugOrId).trim();
  if (!decoded) return null;

  const byId = members.find((m) => m.id === decoded);
  if (byId) return byId;

  const lower = decoded.toLowerCase();
  const bySlug = members.find(
    (m) => memberProfileSlug(m, members) === lower
  );
  if (bySlug) return bySlug;

  const fallbackSlug = slugifyProfile(decoded);
  return members.find((m) => slugifyProfile(m.name) === fallbackSlug) ?? null;
}
