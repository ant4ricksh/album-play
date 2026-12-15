// Standalone replacements for the Muse space SDK client helpers.
// The action client POSTs { action, args } to the Vercel function at
// /api/actions and returns the typed JSON response.
import { QueryClient } from "@tanstack/react-query";
import type { CSSProperties } from "react";

export const spaceQueryClient = new QueryClient();

export function SafeAreaTopScrim({ backgroundColor }: { backgroundColor?: string }) {
  const style: CSSProperties = {
    position: "fixed", top: 0, left: 0, right: 0,
    height: "env(safe-area-inset-top, 0px)",
    background: backgroundColor ?? "transparent",
    pointerEvents: "none", zIndex: 50,
  };
  return <div aria-hidden style={style} />;
}

export const actionFields = <T,>() =>
  ({ fetchVideos: { urlsText: { maxLength: 4000 } } }) as {
    fetchVideos: { urlsText: { maxLength: number } };
  };

type ActionDef = {
  request: { _output: unknown; _input: unknown };
  response: { _output: unknown; _input: unknown };
  handler: (ctx: never, args: never) => Promise<unknown>;
};
export type ApiResponse<T, K extends keyof T> =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  T[K] extends (...args: any[]) => Promise<infer R> ? R : never;
export type ApiRequest<T, K extends keyof T> =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  T[K] extends (args: infer A) => Promise<any> ? A : never;

type ReqOf<D> = D extends { request: { _input: infer I } } ? I : never;
type ResOf<D> = D extends { response: { _output: infer O } } ? O : never;

export function createActionClient<T extends Record<string, ActionDef>>() {
  return new Proxy({} as Record<string, (args: unknown) => Promise<unknown>>, {
    get: (_, action: string) => async (args: unknown) => {
      const res = await fetch("/api/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, args }),
      });
      if (!res.ok) throw new Error("Request failed. Check the link and try again.");
      return res.json();
    },
  }) as { [K in keyof T]: (args: ReqOf<T[K]>) => Promise<ResOf<T[K]>> };
}
