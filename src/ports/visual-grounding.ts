export type VisualGrounding = (
  apiKey: string,
  target: string,
  image: string,
  signal: AbortSignal,
) => Promise<{ x: number; y: number } | null>;
