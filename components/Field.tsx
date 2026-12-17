import type { ComponentProps, ReactNode } from "react";

// Label + isian + catatan; catatan dihubungkan ke isian lewat aria-describedby
export default function Field({ id, label, note, className, ...props }: ComponentProps<"input"> & { id: string; label: ReactNode; note?: ReactNode }) {
  const noteId = note ? `${id}-catatan` : undefined;
  return (
    <div>
      <label className="lbl" htmlFor={id}>{label}</label>
      <input id={id} className={className ? `fld ${className}` : "fld"} aria-describedby={noteId} {...props} />
      {note && <div id={noteId} style={{ marginTop: 4, fontSize: 13, color: "#6B7280" }}>{note}</div>}
    </div>
  );
}
