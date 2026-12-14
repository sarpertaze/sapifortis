import { createContext, useContext, useId, useState, type ReactNode } from "react";
import "./disclosure.css";

type Group = { values: Record<string, boolean>; set: (key: string, value: boolean) => void };
export const DisclosureGroup = createContext<Group | null>(null);
export const SectionVisible = createContext(true);

export function Disclosure({ title, children, className = "", initial = true, sectionId, id, hidden = false, level = 2, count, controls }: {
  controls?: ReactNode;
  title: ReactNode; children: ReactNode; className?: string; initial?: boolean; sectionId?: string;
  id?: string; hidden?: boolean; level?: 2 | 3; count?: number;
}) {
  const uid = useId();
  const key = sectionId ?? uid;
  const group = useContext(DisclosureGroup);
  const visible = useContext(SectionVisible);
  const [local, setLocal] = useState(initial);
  const open = group?.values[key] ?? group?.values["*"] ?? local;
  const Heading = level === 2 ? "h2" : "h3";
  return <section id={id} className={"disclosure " + className} hidden={hidden} aria-labelledby={key}>
    {controls}
    <Heading id={key} className="disclosure-heading">
      <button type="button" className="disclosure-toggle" aria-expanded={open} aria-controls={uid + "-body"}
        onClick={() => group ? group.set(key, !open) : setLocal(!open)}>
        {title}
        {count !== undefined && <span className="disclosure-count">{count}</span>}
        <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16">
          <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </svg>
      </button>
    </Heading>
    <div className="disclosure-body" id={uid + "-body"} hidden={!open}>
      <SectionVisible.Provider value={visible && open && !hidden}>{children}</SectionVisible.Provider>
    </div>
  </section>;
}
