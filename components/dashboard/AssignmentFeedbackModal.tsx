"use client";

import { useState } from "react";
import { getSupabase } from "@/lib/supabase";
import type { Assignment } from "./types";

interface Props {
  assignment: Assignment;
  onClose: () => void;
  onSaved: () => void;
}

// Même limite que la contrainte en base (instructor_assignments_feedback_length_check).
const MAX_LEN = 500;

const FIELDS = [
  { key: "keep", label: "À maintenir", placeholder: "Ce qui marche et doit rester" },
  { key: "work", label: "À travailler", placeholder: "Un point précis à améliorer" },
  { key: "next", label: "Prochaine séance", placeholder: "Ce que le tireur fera la prochaine fois" },
] as const;

type FieldKey = (typeof FIELDS)[number]["key"];

/**
 * Retour de l'instructeur après une séance assignée terminée, comme dans
 * l'app (fiche tireur, « RETOURS DE SÉANCE »). Champ vide = NULL ; la base
 * pose feedback_at et refuse l'écriture à tout autre compte que l'instructeur.
 */
export function AssignmentFeedbackModal({ assignment, onClose, onSaved }: Props) {
  const [values, setValues] = useState<Record<FieldKey, string>>({
    keep: assignment.feedback_keep ?? "",
    work: assignment.feedback_work ?? "",
    next: assignment.feedback_next ?? "",
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    const clean = (v: string) => (v.trim().length > 0 ? v.trim() : null);
    try {
      const { data, error: updateError } = await getSupabase()
        .from("instructor_assignments")
        .update({
          feedback_keep: clean(values.keep),
          feedback_work: clean(values.work),
          feedback_next: clean(values.next),
        })
        .eq("id", assignment.id)
        .select("id");
      if (updateError) throw updateError;
      // RLS : 0 ligne modifiée sans erreur si le compte n'a pas le droit.
      if (!data || data.length === 0) {
        throw new Error("Enregistrement du retour impossible");
      }
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Enregistrement du retour impossible");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 px-4 py-6">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto border border-[#1A1A1A] bg-[#0A0A0A]">
        <div className="flex items-center justify-between border-b border-[#1A1A1A] px-6 py-4">
          <h3 className="font-mono text-base font-bold uppercase tracking-[0.18em] text-white">
            Retour au tireur
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="font-mono text-xs font-semibold uppercase tracking-[0.18em] text-[#888] transition-colors hover:text-white"
          >
            Fermer
          </button>
        </div>

        <form onSubmit={onSubmit} className="space-y-5 px-6 py-5">
          <div>
            <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.22em] text-[#888]">
              {assignment.title}
            </p>
            <p className="mt-2 font-mono text-[11px] leading-relaxed text-[#888]">
              Visible par le tireur dans l&apos;app, contrairement à tes notes. Un
              retour court suffit, et pas après chaque séance : un retour moins
              fréquent aide à mieux retenir.
            </p>
          </div>

          {FIELDS.map((f) => (
            <label key={f.key} className="block">
              <span className="mb-2 block font-mono text-[10px] font-semibold uppercase tracking-[0.22em] text-[#888]">
                {f.label}
              </span>
              <textarea
                value={values[f.key]}
                onChange={(e) =>
                  setValues((v) => ({ ...v, [f.key]: e.target.value }))
                }
                rows={3}
                maxLength={MAX_LEN}
                className="w-full resize-none border border-[#1A1A1A] bg-black px-3 py-2.5 font-mono text-sm text-white outline-none transition-colors focus:border-[#7A0000]"
                placeholder={f.placeholder}
              />
            </label>
          ))}

          {error && (
            <div className="border border-[#E84040]/50 bg-[#E84040]/[0.08] px-3 py-2 font-mono text-xs text-[#E84040]">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-[#1A1A1A] pt-5">
            <button
              type="button"
              onClick={onClose}
              className="border border-[#1A1A1A] bg-transparent px-4 py-2.5 font-mono text-xs font-semibold uppercase tracking-[0.2em] text-[#888] transition-colors hover:border-[#333] hover:text-white"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="border border-[#7A0000] bg-[#7A0000] px-5 py-2.5 font-mono text-xs font-semibold uppercase tracking-[0.2em] text-white transition-colors hover:bg-[#9A0000] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? "Envoi…" : "Envoyer"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
