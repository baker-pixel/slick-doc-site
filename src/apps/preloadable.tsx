import { lazy, type ComponentType } from "react";

/**
 * React.lazy that renders straight away once preload() has finished, so the first paint
 * doesn't swap prerendered HTML for a loading spinner.
 */
export function preloadable(load: () => Promise<{ default: ComponentType }>) {
  let Loaded: ComponentType | undefined;
  const preload = () => load().then((m) => ((Loaded = m.default), m));
  const Lazy = lazy(preload);
  const Page = () => (Loaded ? <Loaded /> : <Lazy />);
  return Object.assign(Page, { preload });
}
