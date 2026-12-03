// Seuils de conformité réglementaire — SOURCE UNIQUE. Fonctions pures, testables
// isolément. Ajuster un seuil = éditer ce fichier, rien d'autre.
//
// Références :
//  - FDO   : ≥ 3 séances validées ET ≥ 720 min (12 h) sur 12 mois glissants.
//  - Club  : ≥ 3 séances 'tir_controle' validées sur 12 mois (la vue agrégée ne
//            distinguant pas le type, tirControle12m est calculé côté page depuis
//            les entrées — cf. carnet/page.tsx).
//  - PIA-207 : pas de seuil en V1 → compteurs bruts affichés.

import type { Regime } from "@/components/dashboard/rangeLog";

// OpMind ne rend jamais de verdict réglementaire (décision de Hamid du 03/12) :
// l'appréciation revient à l'instructeur et à l'autorité compétente. Ce fichier
// ne fournit que les repères chiffrés et leur libellé, jamais « conforme ».

export const THRESHOLDS = {
  fdo: { minSessions: 3, minMinutes: 720 },
  club: { minTirControle: 3 },
  pia207: null,
} as const;

/** Libellés FR des seuils par régime — SOURCE UNIQUE (UI + exports PDF). */
export const REQUIREMENT_LABELS: Record<Regime, string> = {
  fdo: "≥ 3 séances et ≥ 12 h / 12 mois",
  club: "≥ 3 tirs contrôlés / 12 mois",
  pia207: "Compteurs indicatifs, sans seuil",
};

/** Mention affichée sous chaque cadran, à la place d'un verdict. */
export const APPRECIATION_NOTICE = "Repère indicatif · appréciation de l'instructeur";
