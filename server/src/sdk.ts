// Standalone replacement for the Muse space SDK server helpers.
// An action is just a zod request/response pair plus a handler; the
// Vercel function in api/actions.ts validates and dispatches it.
import { z } from "zod";

export { z };

export type BlobStore = {
  head: (key: string) => Promise<{ key: string; sizeBytes: number; createdAtMs: number } | null>;
  getUrl: (key: string) => Promise<string>;
  list: (prefix?: string) => Promise<{ key: string; sizeBytes: number; createdAtMs: number }[]>;
  delete: (key: string) => Promise<void>;
  put: (key: string, data: ArrayBuffer, opts?: { contentType?: string }) => Promise<void>;
};

export type ActionContext = {
  blobs: BlobStore;
};

export type ActionDefinition<
  ReqSchema extends z.ZodType = z.ZodType,
  ResSchema extends z.ZodType = z.ZodType,
> = {
  description: string;
  request: ReqSchema;
  response: ResSchema;
  handler: (ctx: ActionContext, args: z.infer<ReqSchema>) => Promise<z.infer<ResSchema>>;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ActionsModule = Record<string, ActionDefinition<any, any>>;

export function defineAction<ReqSchema extends z.ZodType, ResSchema extends z.ZodType>(
  def: ActionDefinition<ReqSchema, ResSchema>,
) {
  return def;
}
