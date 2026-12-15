// Typed RPC client. Types come straight from `server/src/actions.ts` — no
// codegen. `createActionClient` returns a proxy that POSTs `{action, args}`
// to `/api/actions` and returns the typed response.
import type { Actions } from "../../server/src/actions.js";
import { createActionClient } from "./shim.js";

export const api = createActionClient<typeof Actions>();
export type { ApiRequest, ApiResponse } from "./shim.js";
