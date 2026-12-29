import { handle } from "@/server/api/router";
import "@/server/api/routes";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type P = { params: Promise<{ path: string[] }> };
const h = async (req: Request, { params }: P) => handle(req, (await params).path);
export { h as GET, h as POST, h as PATCH, h as PUT, h as DELETE };
