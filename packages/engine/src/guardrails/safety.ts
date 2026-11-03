import type { Language } from "../types.ts";

/**
 * Health guardrails (PRD v3, section 09).
 *
 * Health Pack agents do administration only. They never diagnose, recommend
 * treatment, interpret results or decide urgency.
 *
 * - Safety redirect: words that MAY indicate an emergency trigger a fixed
 *   "call 112 / the clinic" message and a staff alert. No assessment is made.
 *   We deliberately over-trigger: a false positive costs one extra message.
 * - Clinical questions are detected and handed to staff.
 */

const EMERGENCY_PATTERNS: RegExp[] = [
  // pt-PT
  /dor (forte|intensa|no peito)/i, /n[aã]o consigo respirar/i, /falta de ar/i, /desmai/i, /sangr(a|ar|amento) (muito|abundante)/i,
  /inconsciente/i, /convuls/i, /avc\b/i, /enfarte/i, /suic[ií]d/i, /matar-me/i, /overdose/i, /incha[çc]o (na cara|na garganta)/i,
  /urg[eê]ncia/i, /emerg[eê]ncia/i,
  // en
  /chest pain/i, /can'?t breathe/i, /short(ness)? of breath/i, /faint(ed|ing)?/i, /bleeding (a lot|heavily)/i,
  /unconscious/i, /seizure/i, /stroke/i, /heart attack/i, /suicid/i, /kill myself/i, /overdose/i, /swelling (in|of) (my )?(face|throat)/i,
  /emergency/i,
  // fr / de / es (minimal)
  /douleur thoracique/i, /brustschmerz/i, /dolor (de|en el) pecho/i, /no puedo respirar/i,
];

const CLINICAL_PATTERNS: RegExp[] = [
  /\b(é normal|is it normal|devo tomar|should i take|que medicamento|which medicine|diagn[oó]stic|resultado(s)? d[aeo]s? an[aá]lise|test results?|interpret)/i,
  /\b(dose|dosagem|antibi[oó]tico|antibiotic|ibuprofen|paracetamol|benuron|brufen)\b/i,
  /\b(o que (é|significa) (isto|esta)|what does (this|my) .* mean|tenho (uma|um) (infe[cç][aã]o|doen[cç]a))/i,
  /\b(preciso de (tratamento|cirurgia)|do i need (treatment|surgery)|qual o melhor tratamento)/i,
];

export type SafetyVerdict =
  | { kind: "emergency"; reply: string; alertStaff: true }
  | { kind: "clinical"; reply: string; handover: true }
  | { kind: "ok" };

const EMERGENCY_REPLY: Record<Language, string> = {
  "pt-PT": "Se isto pode ser uma emergência, ligue já para o 112 ou para a clínica. Já avisei a nossa equipa.",
  en: "If this could be an emergency, please call 112 or the clinic now. I have alerted our team.",
  fr: "S'il peut s'agir d'une urgence, appelez immédiatement le 112 ou la clinique. J'ai prévenu notre équipe.",
  de: "Falls es ein Notfall sein könnte, rufen Sie bitte sofort die 112 oder die Klinik an. Ich habe unser Team informiert.",
  es: "Si puede ser una emergencia, llame ahora al 112 o a la clínica. He avisado a nuestro equipo.",
  it: "Se potrebbe trattarsi di un'emergenza, chiami subito il 112 o la clinica. Ho avvisato il nostro team.",
};

const CLINICAL_REPLY: Record<Language, string> = {
  "pt-PT": "Essa questão deve ser vista pelo médico. Posso marcar uma consulta ou pedir a um colega que ligue. O que prefere?",
  en: "That question should be answered by a clinician. I can book an appointment or ask a colleague to call you. Which do you prefer?",
  fr: "Cette question doit être vue par un praticien. Je peux prendre rendez-vous ou demander à un collègue de vous appeler.",
  de: "Diese Frage sollte ein Arzt beantworten. Ich kann einen Termin buchen oder einen Kollegen bitten, Sie anzurufen.",
  es: "Esa pregunta debe verla un profesional. Puedo reservar una cita o pedir a un compañero que le llame.",
  it: "Questa domanda deve essere valutata da un medico. Posso prenotare un appuntamento o chiedere a un collega di chiamarla.",
};

export function healthSafetyCheck(text: string, lang: Language): SafetyVerdict {
  if (EMERGENCY_PATTERNS.some((r) => r.test(text))) {
    return { kind: "emergency", reply: EMERGENCY_REPLY[lang], alertStaff: true };
  }
  if (CLINICAL_PATTERNS.some((r) => r.test(text))) {
    return { kind: "clinical", reply: CLINICAL_REPLY[lang], handover: true };
  }
  return { kind: "ok" };
}

/** Booking chats must not collect health details (PRD 09, data minimisation). */
export const BOOKING_FIELDS = ["name", "phone", "appointmentType", "preferredTime"] as const;

/**
 * Output filter: blocks model replies that look like medical advice before they
 * are sent. Belt and braces on top of the prompt.
 */
export function looksLikeMedicalAdvice(reply: string): boolean {
  return /\b(recomendo (que )?tome|deve tomar|tome \d|take \d+ ?mg|you should take|it is (probably|likely) (a|an) |provavelmente (é|tem) )/i.test(reply);
}

/** AI disclosure, required at the start of every conversation (EU AI Act Art. 50). */
export function aiDisclosure(lang: Language, business: string): string {
  const t: Record<Language, string> = {
    "pt-PT": `Olá! Sou o assistente virtual da ${business}. Posso ajudar a marcar consultas e responder a dúvidas. Se preferir, passo a um colega.`,
    en: `Hello! I'm the virtual assistant of ${business}. I can help you book and answer questions. If you prefer, I'll pass you to a colleague.`,
    fr: `Bonjour ! Je suis l'assistant virtuel de ${business}. Je peux vous aider à prendre rendez-vous. Si vous préférez, je vous passe un collègue.`,
    de: `Hallo! Ich bin der virtuelle Assistent von ${business}. Ich helfe bei Terminen und Fragen. Auf Wunsch verbinde ich Sie mit einem Kollegen.`,
    es: `¡Hola! Soy el asistente virtual de ${business}. Puedo ayudarle a reservar. Si lo prefiere, le paso con un compañero.`,
    it: `Salve! Sono l'assistente virtuale di ${business}. Posso aiutarla a prenotare. Se preferisce, la passo a un collega.`,
  };
  return t[lang];
}
