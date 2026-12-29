import type { Role } from "@/generated/prisma/enums";

const RANK: Record<Role, number> = { VIEWER: 0, MEMBER: 1, MANAGER: 2, ADMIN: 3, OWNER: 4 };
export const hasRole = (role: Role, min: Role) => RANK[role] >= RANK[min];
