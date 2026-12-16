export type Api = <T>(path: string, options?: RequestInit) => Promise<T>;
export type Company = { id: string; code: string; name: string };
export type Capability = { permissionCode: string; unitId: string | null };
export type Profile = Company & {
  email: string | null;
  phone: string | null;
  address: string | null;
  active: boolean;
};
export type Unit = Profile & { kind: string; parentId: string | null };
export type Person = { id: string; email: string };
export type Assignment = {
  id: string;
  userId: string;
  unitId: string | null;
  managerId: string | null;
  effectiveFrom: string;
  effectiveUntil: string | null;
  user: { email: string; name?: string };
  manager: { email: string; name?: string } | null;
  unit: { name: string; code: string } | null;
};
export type Page<T> = { items: T[]; page: number; size: number; total: number };

export async function request<T>(
  path: string,
  options?: RequestInit,
): Promise<T> {
  const response = await fetch("/api" + path, {
    ...options,
    cache: "no-store",
    credentials: "same-origin",
    headers: {
      ...(options?.body ? { "Content-Type": "application/json" } : {}),
      "X-Admin-Browser": "1",
    },
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const message = Array.isArray(data?.message)
      ? data.message.join(". ")
      : data?.message;
    const error = new Error(
      typeof message === "string"
        ? message
        : `Request failed (${response.status})`,
    );
    if (response.status === 401) error.name = "Unauthorized";
    if (Array.isArray(data?.issues))
      Object.assign(error, { issues: data.issues });
    throw error;
  }
  if (response.status === 204) return undefined as T;
  return response.json();
}
