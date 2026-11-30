"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { getSupabase } from "@/lib/supabase";
import styles from "@/components/dashboard/dashboard.module.css";
import carnet from "./carnet.module.css";
import { Breadcrumb, EmptyState } from "@/components/dashboard/ui";
import { formatDate, resolveShooterNames } from "@/components/dashboard/data";
import { RangeLogForm } from "@/components/dashboard/RangeLogForm";
import {
  PlanBlockedNotice,
  supabaseErrorCode,
} from "@/components/dashboard/planError";
import { downloadRangeLogPdf } from "@/lib/rangeLogPdf";
import {
  evaluateCompliance,
  THRESHOLDS,
  type ComplianceVerdict,
} from "@/lib/complianceThresholds";
import type { Shooter } from "@/components/dashboard/types";
import {
  fetchDeclaredRegimes,
  fetchRangeLogEntries,
  fetchRangeLogCompliance,
  validateRangeLogEntry,
  awaitsShooterAnswer,
  regimeLabel,
  sessionTypeLabel,
  fmtDuration,
  REGIME_LABELS,
  VALIDATION_LABELS,
  type RangeLogAcknowledgement,
  type RangeLogEntry,
  type RegimeCompliance,
  type Regime,
  type ValidationStatus,
} from "@/components/dashboard/rangeLog";

/* ────────────────────────────── Tokens ───────────────────────────────── */

const STATUS_COLOR: Record<ValidationStatus, string> = {
  draft: "#888888",
  pending: "#FFB300",
  validated: "#5ad99b",
  rejected: "#E84040",
};
const VERDICT_COLOR: Record<ComplianceVerdict, string> = {
  conforme: "#5ad99b",
  non_conforme: "#E84040",
  na: "#888888",
};

/** Minutes → « Xh » si pile, sinon « XhYY » (ex: 30 → « 0h30 », 90 → « 1h30 »).
 *  Exact, jamais arrondi à l'heure. */
function fmtHours(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m === 0 ? `${h}h` : `${h}h${String(m).padStart(2, "0")}`;
}

/* ────────────────────────────── Page ─────────────────────────────────── */

export default function CarnetPage() {
  return (
    <Suspense
      fallback={
        <div className="px-6 py-10 font-mono text-xs uppercase tracking-[0.22em] text-[#666]">
          Chargement…
        </div>
      }
    >
      <CarnetDetail />
    </Suspense>
  );
}

function CarnetDetail() {
  const params = useSearchParams();
  const router = useRouter();
  const id = params.get("id");

  const [shooter, setShooter] = useState<Shooter | null>(null);
  const [entries, setEntries] = useState<RangeLogEntry[]>([]);
  const [compliance, setCompliance] = useState<RegimeCompliance[]>([]);
  // Régimes déclarés, précédence résolue par rangeLog. null = rien de déclaré
  // → on garde les trois cartes, comme avant.
  const [declaredRegimes, setDeclaredRegimes] = useState<Regime[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [noteById, setNoteById] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // Erreur brute conservée à part : OM002 se rend avec son hint et un CTA.
  const [planError, setPlanError] = useState<unknown>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const sb = getSupabase();
      const { data: row, error: sErr } = await sb
        .from("instructor_shooters")
        .select(
          "id,instructor_id,shooter_id,name,unit,grade,specialite,instructor_notes,status,linked_at,invite_code,invite_status,carnet_regimes"
        )
        .eq("id", id)
        .maybeSingle();
      if (sErr) throw sErr;
      if (!row) {
        setError("Tireur introuvable");
        setShooter(null);
        setEntries([]);
        setCompliance([]);
        return;
      }
      const s = row as Shooter;
      const [ent, comp, declared, [resolved]] = await Promise.all([
        fetchRangeLogEntries(s),
        fetchRangeLogCompliance(s),
        fetchDeclaredRegimes(s),
        // Nom affiché (et exporté dans le PDF) = profil lié, comme la fiche.
        resolveShooterNames([s]),
      ]);
      setShooter(resolved ?? s);
      setEntries(ent);
      setCompliance(comp);
      setDeclaredRegimes(declared);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erreur de chargement");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const onValidate = useCallback(
    async (entry: RangeLogEntry, action: "validate" | "reject") => {
      setBusyId(entry.id);
      setActionError(null);
      setPlanError(null);
      try {
        const note = noteById[entry.id]?.trim();
        await validateRangeLogEntry(entry.id, action, note || undefined);
        await load();
      } catch (e) {
        // OM002 (validate_range_log_entry) : formule inactive. Message et hint
        // viennent de la base et sont rendus tels quels, avec le CTA — pas de
        // reformulation en « Action impossible ».
        if (supabaseErrorCode(e) === "OM002") {
          setPlanError(e);
        } else {
          setActionError(
            `Action impossible : ${
              e instanceof Error ? e.message : "erreur inconnue"
            }`
          );
        }
      } finally {
        setBusyId(null);
      }
    },
    [noteById, load]
  );

  if (!id) {
    return (
      <div className="px-6 py-10">
        <p className="font-mono text-xs uppercase tracking-[0.22em] text-[#E84040]">
          ID de tireur manquant
        </p>
        <Link
          href="/dashboard/mes-tireurs"
          className="mt-4 inline-block font-mono text-xs uppercase tracking-[0.22em] text-[#888] hover:text-white"
        >
          ← Retour
        </Link>
      </div>
    );
  }

  // Séance affichée dans le panneau : celle cliquée, sinon la première en
  // attente (la tâche de l'instructeur), sinon la plus récente.
  const selected =
    entries.find((e) => e.id === selectedId) ??
    entries.find((e) => e.validation_status === "pending") ??
    entries[0] ??
    null;
  const pendingCount = entries.filter(
    (e) => e.validation_status === "pending"
  ).length;

  const panel = selected ? (
    <ValidationPanel
      entry={selected}
      pendingCount={pendingCount}
      note={noteById[selected.id] ?? ""}
      onNote={(v) => setNoteById((m) => ({ ...m, [selected.id]: v }))}
      busy={busyId === selected.id}
      onAction={(a) => onValidate(selected, a)}
    />
  ) : null;
  const exportBlock = shooter ? (
    <ExportBlock shooter={shooter} entries={entries} />
  ) : null;

  return (
    <div className={`${styles.page} px-6 py-8 md:px-10 md:py-10`}>
      <Breadcrumb
        items={[
          { label: "Tableau de bord", href: "/dashboard" },
          { label: "Mes Tireurs", href: "/dashboard/mes-tireurs" },
          { label: shooter?.name ?? "…", href: `/dashboard/shooter?id=${id}` },
          { label: "Carnet" },
        ]}
      />

      <button
        type="button"
        onClick={() => router.push(`/dashboard/shooter?id=${id}`)}
        className={styles["back-link"]}
      >
        <svg viewBox="0 0 14 14" fill="none">
          <path d="M9 2L4 7l5 5" stroke="currentColor" strokeWidth="1.5" />
        </svg>
        Retour à la fiche
      </button>

      {error && (
        <div className="mb-6 border border-[#E84040]/50 bg-[#E84040]/[0.08] px-4 py-3 font-mono text-xs uppercase tracking-[0.22em] text-[#E84040]">
          {error}
        </div>
      )}

      {loading && !shooter ? (
        <EmptyState>Chargement…</EmptyState>
      ) : !shooter ? null : (
        <div className={carnet.layout}>
          <section className={carnet.main}>
            {/* HEADER */}
            <div className={styles["page-head"]}>
              <div>
                <div className={styles.eyebrow}>
                  Module · Carnet réglementaire
                </div>
                <h1 className={styles.title}>{shooter.name}</h1>
                <div className={styles["title-sub"]}>
                  Registre des séances réglementaires · validation instructeur
                </div>
              </div>
            </div>

            {/* CONFORMITÉ — cadrans 12 mois */}
            <ComplianceDials
              compliance={compliance}
              entries={entries}
              declaredRegimes={declaredRegimes}
            />

            {/* REGISTRE */}
            <div className={carnet["reg-head"]}>
              <span className={carnet["reg-title"]}>
                Registre · chronologie ·{" "}
                <strong>
                  {entries.length} {entries.length > 1 ? "séances" : "séance"}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => setFormOpen(true)}
                className={carnet["btn-add"]}
              >
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                  <path
                    d="M6 1v10M1 6h10"
                    stroke="currentColor"
                    strokeWidth="1.6"
                  />
                </svg>
                Saisir une séance
              </button>
            </div>

            {planError != null && (
              <div style={{ marginBottom: 16 }}>
                <PlanBlockedNotice error={planError} />
              </div>
            )}

            {actionError && (
              <div className="mb-4 border border-[#E84040]/50 bg-[#E84040]/[0.08] px-4 py-3 font-mono text-xs uppercase tracking-[0.18em] text-[#E84040]">
                {actionError}
              </div>
            )}

            {entries.length === 0 ? (
              <div className={carnet.panel} style={{ marginBottom: 32 }}>
                <EmptyState>Aucune séance au carnet</EmptyState>
              </div>
            ) : (
              <div className={carnet.timeline} style={{ marginBottom: 32 }}>
                {entries.map((e) => (
                  <div key={e.id}>
                    <EntryItem
                      entry={e}
                      selected={selected?.id === e.id}
                      onSelect={() => setSelectedId(e.id)}
                    />
                    {/* Une colonne : le panneau sous la séance choisie. */}
                    {selected?.id === e.id && (
                      <div className={carnet["inline-only"]}>{panel}</div>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className={carnet["inline-only"]}>{exportBlock}</div>
          </section>

          {/* Deux colonnes : panneau fixe à droite. */}
          <aside className={carnet.side}>
            {panel}
            {exportBlock}
          </aside>

          {formOpen && (
            <RangeLogForm
              shooter={shooter}
              onClose={() => setFormOpen(false)}
              onCreated={() => load()}
            />
          )}
        </div>
      )}
    </div>
  );
}

/* ────────────────────────── Conformité (cadrans) ─────────────────────── */

function ComplianceDials({
  compliance,
  entries,
  declaredRegimes,
}: {
  compliance: RegimeCompliance[];
  entries: RangeLogEntry[];
  declaredRegimes: Regime[] | null;
}) {
  // Régimes déclarés uniquement. null = rien de déclaré → les trois, comme
  // avant : on ne masque jamais un carnet faute de déclaration.
  const regimes = declaredRegimes ?? (Object.keys(REGIME_LABELS) as Regime[]);
  // Séances 'tir_controle' validées sur 12 mois glissants (seuil club) : la vue
  // agrégée ne distingue pas le type, on le dérive des entrées chargées (D3).
  const cutoff = Date.now() - 365 * 86400000;
  const tirControleByRegime = new Map<Regime, number>();
  for (const e of entries) {
    if (
      e.session_type === "tir_controle" &&
      e.validation_status === "validated" &&
      +new Date(e.date) >= cutoff
    ) {
      tirControleByRegime.set(
        e.regime,
        (tirControleByRegime.get(e.regime) ?? 0) + 1
      );
    }
  }
  return (
    <div className={carnet.dials}>
      {regimes.map((r) => {
        const c = compliance.find((x) => x.regime === r);
        const sessions = c?.validated_sessions_12m ?? 0;
        const minutes = c?.validated_minutes_12m ?? 0;
        const rounds = c?.validated_rounds_12m ?? 0;
        const tirControle = tirControleByRegime.get(r) ?? 0;
        const result = evaluateCompliance({
          regime: r,
          sessions12m: sessions,
          minutes12m: minutes,
          rounds12m: rounds,
          tirControle12m: tirControle,
        });
        // Cadran : séances comptées / seuil (source unique THRESHOLDS).
        // PIA-207 n'a pas de seuil : anneau pointillé, compteur brut.
        const dial =
          r === "fdo"
            ? {
                done: sessions,
                target: THRESHOLDS.fdo.minSessions as number | null,
                main: `${fmtHours(minutes)} sur ${fmtHours(THRESHOLDS.fdo.minMinutes)}`,
                sub: `${rounds} cartouches · ${result.requirement}`,
              }
            : r === "club"
              ? {
                  done: tirControle,
                  target: THRESHOLDS.club.minTirControle as number | null,
                  main: `${tirControle} ${tirControle > 1 ? "tirs contrôlés" : "tir contrôlé"}`,
                  sub: `${sessions} ${sessions > 1 ? "séances" : "séance"} · ${result.requirement}`,
                }
              : {
                  done: sessions,
                  target: null as number | null,
                  main: `${fmtHours(minutes)} · ${rounds} cartouches`,
                  sub: `12 derniers mois · ${result.requirement}`,
                };
        const pct =
          dial.target == null
            ? 0
            : Math.min(100, Math.round((dial.done / dial.target) * 100));
        const color = VERDICT_COLOR[result.verdict];
        return (
          <div key={r} className={carnet.dial}>
            <div className={carnet["dial-head"]}>
              <span>{REGIME_LABELS[r]}</span>
            </div>
            <div className={carnet["dial-body"]}>
              <div
                className={`${carnet.ring} ${dial.target == null ? carnet.na : ""}`}
                style={
                  dial.target == null
                    ? undefined
                    : {
                        background: `conic-gradient(${color} 0 ${pct}%, var(--surface-3) ${pct}% 100%)`,
                      }
                }
                aria-hidden
              >
                <span className={carnet["ring-core"]}>
                  {dial.target == null
                    ? dial.done
                    : `${dial.done}/${dial.target}`}
                </span>
              </div>
              <div style={{ minWidth: 0 }}>
                <div className={carnet["dial-verdict"]} style={{ color }}>
                  {result.label}
                </div>
                <div className={carnet["dial-main"]}>{dial.main}</div>
                <div className={carnet["dial-sub"]}>{dial.sub}</div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ─────────────────────────────── Registre ────────────────────────────── */

function ackText(ack?: RangeLogAcknowledgement): {
  label: string;
  color: string;
} {
  if (!ack) return { label: "Sans réponse du tireur", color: "var(--dim)" };
  return ack.status === "confirmed"
    ? { label: "Confirmée par le tireur", color: "var(--green)" }
    : { label: "Contestée par le tireur", color: "var(--red)" };
}

function statusLine(e: RangeLogEntry): string {
  switch (e.validation_status) {
    case "pending":
      return "Attend votre validation";
    case "validated":
      return `Validée par ${e.validator_name || "—"}${
        e.validated_at ? ` le ${formatDate(e.validated_at)}` : ""
      }`;
    case "rejected":
      return "Rejetée";
    case "draft":
    default:
      return "Brouillon du tireur";
  }
}

function EntryItem({
  entry: e,
  selected,
  onSelect,
}: {
  entry: RangeLogEntry;
  selected: boolean;
  onSelect: () => void;
}) {
  const c = STATUS_COLOR[e.validation_status];
  const meta = [
    `${e.rounds_fired} cart.`,
    e.duration_minutes ? fmtDuration(e.duration_minutes) : null,
    e.weapon_label,
    e.location,
  ].filter(Boolean);
  const ack = awaitsShooterAnswer(e) ? ackText(e.acknowledgement) : null;
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`${carnet.event} ${selected ? carnet.selected : ""}`}
      style={{ "--c": c, "--sel": c } as React.CSSProperties}
    >
      <span
        className={`${carnet.dot} ${
          e.validation_status === "draft" ? carnet.hollow : ""
        }`}
        aria-hidden
      />
      <div className={carnet["ev-title"]}>
        {formatDate(e.date)} · {sessionTypeLabel(e.session_type)} ·{" "}
        {regimeLabel(e.regime)}
      </div>
      <div className={carnet["ev-meta"]}>
        {meta.join(" · ")} ·{" "}
        <span className={carnet["ev-status"]}>{statusLine(e)}</span>
      </div>
      {ack && (
        <div className={carnet["ev-ack"]} style={{ color: ack.color }}>
          {ack.label}
          {e.acknowledgement
            ? ` · ${formatDate(e.acknowledgement.acknowledged_at)}`
            : ""}
        </div>
      )}
    </button>
  );
}

/* ───────────────────────── Panneau de validation ─────────────────────── */

function ValidationPanel({
  entry: e,
  pendingCount,
  note,
  onNote,
  busy,
  onAction,
}: {
  entry: RangeLogEntry;
  pendingCount: number;
  note: string;
  onNote: (v: string) => void;
  busy: boolean;
  onAction: (a: "validate" | "reject") => void;
}) {
  // Double signature : réponse du tireur, en lecture seule (il répond depuis
  // l'app). Seulement sur les séances qu'il n'a pas saisies.
  const answers = awaitsShooterAnswer(e);
  const ack = answers ? e.acknowledgement : undefined;
  const ackInfo = answers ? ackText(ack) : null;
  return (
    <div className={carnet.panel}>
      <div className={carnet.eyebrow}>
        Validation ·{" "}
        {pendingCount > 0 ? (
          <strong>{pendingCount} en attente</strong>
        ) : (
          "aucune en attente"
        )}
      </div>
      <div className={carnet["panel-title"]}>
        {sessionTypeLabel(e.session_type)} · {formatDate(e.date)}
      </div>

      <dl className={carnet.kv}>
        <dt>Statut</dt>
        <dd>
          <span
            className={carnet.tag}
            style={
              { "--c": STATUS_COLOR[e.validation_status] } as React.CSSProperties
            }
          >
            {VALIDATION_LABELS[e.validation_status]}
          </span>
        </dd>
        <dt>Régime</dt>
        <dd>{regimeLabel(e.regime)}</dd>
        <dt>Lieu</dt>
        <dd>{e.location || "—"}</dd>
        <dt>Munitions</dt>
        <dd>
          {e.rounds_fired} cartouches{e.caliber ? ` · ${e.caliber}` : ""}
        </dd>
        <dt>Durée</dt>
        <dd>{fmtDuration(e.duration_minutes)}</dd>
        <dt>Arme</dt>
        <dd>{e.weapon_label || "—"}</dd>
        {ackInfo && (
          <>
            <dt>Tireur</dt>
            <dd style={{ color: ackInfo.color }}>
              {ackInfo.label}
              {ack ? ` · ${formatDate(ack.acknowledged_at)}` : ""}
            </dd>
          </>
        )}
      </dl>

      {/* Contestation : à lire avant de valider. */}
      {ack?.status === "contested" && ack.reason && (
        <div className={`${carnet.notice} ${carnet.contested}`}>
          <span className={carnet.label} style={{ color: "var(--red)" }}>
            Motif du tireur
          </span>
          {ack.reason}
        </div>
      )}

      {/* Verrou : entrée validée = immuable, aucune action */}
      {e.validation_status === "validated" && (
        <div className={carnet.notice}>
          Validée par <strong>{e.validator_name || "—"}</strong>
          {e.validator_qualification ? ` · ${e.validator_qualification}` : ""}
          {e.validated_at ? ` · ${formatDate(e.validated_at)}` : ""}. Entrée
          verrouillée.
        </div>
      )}

      {e.validation_status === "rejected" && (
        <div className={carnet.notice}>
          Rejetée.
          {e.validation_note ? (
            <>
              {" "}
              Motif : <strong>{e.validation_note}</strong>
            </>
          ) : null}
        </div>
      )}

      {e.validation_status === "draft" && (
        <div className={carnet.notice}>
          Brouillon du tireur : il doit la soumettre avant validation.
        </div>
      )}

      {/* Actions de validation : sur pending uniquement (D1) */}
      {e.validation_status === "pending" && (
        <>
          <textarea
            value={note}
            onChange={(ev) => onNote(ev.target.value)}
            placeholder="Note de validation (facultative)"
            aria-label="Note de validation (facultative)"
            disabled={busy}
            className={carnet.note}
          />
          <div className={carnet.sign}>
            Votre nom et votre qualification sont apposés à la validation,
            avec la date.
          </div>
          <button
            type="button"
            onClick={() => onAction("validate")}
            disabled={busy}
            className={carnet["btn-validate"]}
          >
            {busy ? "…" : "Valider la séance"}
          </button>
          <button
            type="button"
            onClick={() => onAction("reject")}
            disabled={busy}
            className={carnet["btn-reject"]}
          >
            {busy ? "…" : "Rejeter"}
          </button>
        </>
      )}
    </div>
  );
}

/* ───────────────────────────── Export officiel ───────────────────────── */

/**
 * Un relevé PDF par régime qui a des séances validées, déclaré ou non : un
 * régime retiré de la fiche garde ainsi son relevé. Le PDF ne prend que les
 * séances validées.
 */
function ExportBlock({
  shooter,
  entries,
}: {
  shooter: Shooter;
  entries: RangeLogEntry[];
}) {
  const regimes = (Object.keys(REGIME_LABELS) as Regime[])
    .map((r) => ({
      regime: r,
      count: entries.filter(
        (e) => e.regime === r && e.validation_status === "validated"
      ).length,
    }))
    .filter((x) => x.count > 0);
  return (
    <div className={carnet.panel}>
      <div className={carnet.eyebrow}>Export officiel</div>
      {regimes.length === 0 ? (
        <div className={carnet["export-note"]}>
          Aucune séance validée : rien à exporter pour l&apos;instant.
        </div>
      ) : (
        regimes.map(({ regime, count }) => (
          <button
            key={regime}
            type="button"
            onClick={() => downloadRangeLogPdf({ shooter, regime, entries })}
            className={carnet["btn-export"]}
          >
            Relevé PDF {regimeLabel(regime)} ({count}{" "}
            {count > 1 ? "séances validées" : "séance validée"})
          </button>
        ))
      )}
    </div>
  );
}
