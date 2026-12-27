/** Web-only platform bridge. Native commands live in the companion Rust desktop repository. */
export const isDesktopNative = (): boolean => false;
export async function invokeDesktop<T = unknown>(command: string, _args?: Record<string, unknown>): Promise<T> {
  throw new Error(`O comando nativo "${command}" só está disponível no aplicativo desktop Rust.`);
}
