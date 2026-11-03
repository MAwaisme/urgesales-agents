import type { Channel, Language } from "../types.ts";

/**
 * Country outbound rules (PRD v3, section 13).
 *
 * PLANNING SUMMARY, NOT LEGAL ADVICE. Every country must be confirmed by counsel
 * before campaigns run there. Countries flagged `verified: false` are blocked from
 * automated cold email until a lawyer signs off (set via config, not code).
 */
export type RecipientType = "company_generic" | "named_person" | "sole_trader";

export interface CountryRule {
  country: string;
  name: string;
  coldEmailB2B: "opt_out" | "consent_required" | "mixed" | "unknown";
  /** Recipient types that may receive cold email under opt-out. */
  coldEmailAllowedFor: RecipientType[];
  defaultChannels: Channel[];
  defaultLanguage: Language;
  verified: boolean;
  note: string;
}

export const COUNTRY_RULES: Record<string, CountryRule> = {
  PT: {
    country: "PT", name: "Portugal", coldEmailB2B: "opt_out", coldEmailAllowedFor: ["company_generic"],
    defaultChannels: ["email", "linkedin_assisted", "phone"], defaultLanguage: "pt-PT", verified: false,
    note: "Legal persons with opt-out; individuals need consent.",
  },
  FR: {
    country: "FR", name: "France", coldEmailB2B: "opt_out", coldEmailAllowedFor: ["company_generic", "named_person"],
    defaultChannels: ["email", "linkedin_assisted"], defaultLanguage: "fr", verified: false,
    note: "Professionals, if relevant to their job, with opt-out.",
  },
  GB: {
    country: "GB", name: "United Kingdom", coldEmailB2B: "opt_out", coldEmailAllowedFor: ["company_generic", "named_person"],
    defaultChannels: ["email", "linkedin_assisted"], defaultLanguage: "en", verified: false,
    note: "Corporate subscribers with opt-out; sole traders need consent.",
  },
  NL: {
    country: "NL", name: "Netherlands", coldEmailB2B: "mixed", coldEmailAllowedFor: ["company_generic"],
    defaultChannels: ["email", "linkedin_assisted"], defaultLanguage: "en", verified: false,
    note: "Mixed; stricter for individuals. To verify.",
  },
  DE: {
    country: "DE", name: "Germany", coldEmailB2B: "consent_required", coldEmailAllowedFor: [],
    defaultChannels: ["linkedin_assisted", "phone", "partner_intro"], defaultLanguage: "de", verified: false,
    note: "Prior consent generally required, even B2B. No cold email.",
  },
  ES: {
    country: "ES", name: "Spain", coldEmailB2B: "consent_required", coldEmailAllowedFor: [],
    defaultChannels: ["linkedin_assisted", "partner_intro"], defaultLanguage: "es", verified: false,
    note: "Prior consent generally required. No cold email.",
  },
  IT: {
    country: "IT", name: "Italy", coldEmailB2B: "consent_required", coldEmailAllowedFor: [],
    defaultChannels: ["linkedin_assisted", "partner_intro"], defaultLanguage: "it", verified: false,
    note: "Consent generally required. No cold email.",
  },
  US: {
    country: "US", name: "United States", coldEmailB2B: "opt_out", coldEmailAllowedFor: ["company_generic", "named_person", "sole_trader"],
    defaultChannels: ["email", "linkedin_assisted"], defaultLanguage: "en", verified: false,
    note: "Opt-out model; full sender details and opt-out required.",
  },
  AE: {
    country: "AE", name: "United Arab Emirates", coldEmailB2B: "unknown", coldEmailAllowedFor: [],
    defaultChannels: ["partner_intro", "linkedin_assisted"], defaultLanguage: "en", verified: false,
    note: "Local rules apply. To verify.",
  },
  SA: {
    country: "SA", name: "Saudi Arabia", coldEmailB2B: "unknown", coldEmailAllowedFor: [],
    defaultChannels: ["partner_intro", "linkedin_assisted"], defaultLanguage: "en", verified: false,
    note: "Local rules apply. To verify.",
  },
};

export interface OutboundCheck {
  allowed: boolean;
  channel: Channel;
  reasons: string[];
  /** Required elements for the message body. */
  mustInclude: ("sender_identity" | "art14_source_notice" | "objection_link")[];
}

export interface OutboundInput {
  country: string;
  recipientType: RecipientType;
  requestedChannel: Channel;
  hasPriorRelationship: boolean; // met at a fair, existing customer, inbound
  suppressed: boolean;
  /** Countries counsel has signed off, from tenant/platform config. */
  counselVerified?: string[];
}

/** Decide whether a first-touch message may be sent on the requested channel. */
export function checkOutbound(input: OutboundInput): OutboundCheck {
  const rule = COUNTRY_RULES[input.country.toUpperCase()];
  const mustInclude: OutboundCheck["mustInclude"] = ["sender_identity", "objection_link"];
  const reasons: string[] = [];

  if (input.suppressed) {
    return { allowed: false, channel: input.requestedChannel, reasons: ["Contact is on the suppression list."], mustInclude };
  }
  if (!rule) {
    return { allowed: false, channel: "partner_intro", reasons: [`No rule set for ${input.country}. Add one and have counsel review it.`], mustInclude };
  }

  if (!input.hasPriorRelationship) mustInclude.push("art14_source_notice");

  // LinkedIn is assisted only: the agent drafts, a human sends.
  if (input.requestedChannel !== "email") {
    if (!rule.defaultChannels.includes(input.requestedChannel) && input.requestedChannel !== "linkedin_assisted") {
      reasons.push(`${input.requestedChannel} is not a default channel for ${rule.name}.`);
    }
    return { allowed: reasons.length === 0, channel: input.requestedChannel, reasons, mustInclude };
  }

  if (input.hasPriorRelationship) {
    return { allowed: true, channel: "email", reasons: ["Prior relationship (fair contact / customer / inbound)."], mustInclude };
  }

  const verified = input.counselVerified?.includes(rule.country) ?? rule.verified;
  if (rule.coldEmailB2B === "consent_required" || rule.coldEmailB2B === "unknown") {
    return {
      allowed: false,
      channel: rule.defaultChannels[0] ?? "partner_intro",
      reasons: [`${rule.name}: ${rule.note} Switch to ${rule.defaultChannels.join(" / ")}.`],
      mustInclude,
    };
  }
  if (!rule.coldEmailAllowedFor.includes(input.recipientType)) {
    return {
      allowed: false,
      channel: rule.defaultChannels.find((c) => c !== "email") ?? "linkedin_assisted",
      reasons: [`${rule.name}: cold email not allowed for ${input.recipientType}.`],
      mustInclude,
    };
  }
  if (!verified) {
    return {
      allowed: false,
      channel: "email",
      reasons: [`${rule.name}: rules not yet confirmed by counsel. Mark as verified in config before sending.`],
      mustInclude,
    };
  }
  return { allowed: true, channel: "email", reasons: [rule.note], mustInclude };
}

/** GDPR Art. 14 source notice, appended to first-touch messages. */
export function art14Notice(lang: Language, p: { company: string; source: string; objectUrl: string }): string {
  const t: Record<Language, string> = {
    en: `You are receiving this because your business contact details are published at ${p.source}. ${p.company} uses them only to propose this business contact. To object or ask what we hold: ${p.objectUrl}`,
    "pt-PT": `Recebe esta mensagem porque os seus contactos profissionais estão publicados em ${p.source}. A ${p.company} usa-os apenas para propor este contacto comercial. Para se opor ou saber que dados temos: ${p.objectUrl}`,
    fr: `Vous recevez ce message car vos coordonnées professionnelles sont publiées sur ${p.source}. ${p.company} les utilise uniquement pour vous proposer ce contact professionnel. Pour vous y opposer : ${p.objectUrl}`,
    de: `Sie erhalten diese Nachricht, weil Ihre geschäftlichen Kontaktdaten auf ${p.source} veröffentlicht sind. ${p.company} nutzt sie nur für diese Geschäftsanfrage. Widerspruch oder Auskunft: ${p.objectUrl}`,
    es: `Recibe este mensaje porque sus datos de contacto profesional están publicados en ${p.source}. ${p.company} los usa solo para proponer este contacto comercial. Para oponerse: ${p.objectUrl}`,
    it: `Riceve questo messaggio perché i suoi contatti professionali sono pubblicati su ${p.source}. ${p.company} li usa solo per proporre questo contatto commerciale. Per opporsi: ${p.objectUrl}`,
  };
  return t[lang];
}
