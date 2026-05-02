declare module "animejs" {
  export type AnimeParams = {
    targets?: unknown;
    translateY?: number | [number, number];
    opacity?: number | [number, number];
    easing?: string;
    duration?: number;
    loop?: boolean;
    [key: string]: unknown;
  };

  export type AnimeInstance = {
    pause: () => void;
  };

  export default function anime(params: AnimeParams): AnimeInstance;
}
