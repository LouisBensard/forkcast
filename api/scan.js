// Vercel Function at /api/scan. The logic is in server/proxy.js.
import { handleScan } from "../server/proxy.js";

export const POST = (request) => handleScan(request);
export const OPTIONS = (request) => handleScan(request);
