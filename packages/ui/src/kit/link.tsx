/** A link that works in both apps: the web app routes with Next, the desktop app with its own router. */
import { createContext, useContext, type AnchorHTMLAttributes, type ReactNode } from "react";

export interface LinkAdapter {
  href(to: string): string;
  navigate(to: string): void;
}

const LinkContext = createContext<LinkAdapter>({ href: (to) => to, navigate: (to) => window.location.assign(to) });

export function LinkProvider({ adapter, children }: { adapter: LinkAdapter; children: ReactNode }) {
  return <LinkContext.Provider value={adapter}>{children}</LinkContext.Provider>;
}

export default function Link({ href, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const adapter = useContext(LinkContext);
  return (
    <a
      {...rest}
      href={adapter.href(href)}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        adapter.navigate(href);
      }}
    />
  );
}
