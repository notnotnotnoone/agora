import { loadModels } from "@/lib/config-loader";
import type { ModelConfigPublic } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const models = loadModels();
    const pub: ModelConfigPublic[] = models.map(({ apiKey: _key, ...rest }) => rest);
    return Response.json(pub);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return Response.json({ error: msg }, { status: 500 });
  }
}
