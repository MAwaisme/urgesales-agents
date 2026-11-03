import {
  AgentRun, aiDisclosure, healthSafetyCheck, knowledgeBlock, looksLikeMedicalAdvice, searchKnowledge,
  type Channel, type Language, type ModelClient, type Store, type Tenant, type Executor,
} from "@urgesales/engine";

/**
 * Health Pack · H1 New patient enquiry -> booking (PRD v3, section 09).
 *
 * Order of checks for every inbound message:
 *  1. Greeting with AI disclosure on the first message.
 *  2. Safety redirect (possible emergency) -> fixed 112 message + urgent staff alert.
 *  3. Clinical question -> fixed redirect + handover. No model call.
 *  4. Booking intent -> collect ONLY name, phone, type, preferred time.
 *  5. Otherwise answer from APPROVED knowledge; unknown -> handover.
 *  6. Output filter blocks anything that looks like medical advice.
 */

export interface InboundMessage {
  conversationId: string;
  channel: Channel;
  from: string;
  text: string;
  language?: Language;
}

export interface FrontDeskReply {
  replies: string[];
  outcome: "emergency" | "clinical_handover" | "answered" | "booking_in_progress" | "booking_pending" | "booked" | "handover" | "pending_approval";
  runId: string;
}

const BOOKING_INTENT = /\b(marcar|marca[cç][aã]o|consulta|agendar|book|appointment|reservar|vaga|disponibilidade|rendez-vous|termin|cita)\b/i;
/** "Quanto custa a consulta?" is an info question, not a booking request. */
const INFO_QUESTION = /\b(quanto custa|pre[cç]o|valor|hor[aá]rio|onde fica|how much|price|cost|opening hours|where are you)\b/i;
const HUMAN_REQUEST = /\b(falar com (algu[eé]m|uma pessoa|um humano)|pessoa real|humano|speak to (a )?(human|person|someone)|real person|rece[cp]ç[aã]o)\b/i;
const COMPLAINT = /\b(reclama[cç][aã]o|queixa|livro de reclama|complain|complaint|p[eé]ssimo|terrible|unacceptable|inaceit[aá]vel)\b/i;

export function detectLanguage(text: string, fallback: Language): Language {
  const t = text.toLowerCase();
  if (/\b(ol[aá]|bom dia|boa tarde|obrigad|consulta|marcar|queria|gostaria|voc[eê]|n[aã]o)\b/.test(t)) return "pt-PT";
  if (/\b(hello|hi|good (morning|afternoon)|appointment|please|thanks|i would|can i|book)\b/.test(t)) return "en";
  if (/\b(bonjour|merci|rendez-vous|je voudrais|s'il vous)\b/.test(t)) return "fr";
  if (/\b(hallo|guten tag|termin|danke|ich m[oö]chte|bitte)\b/.test(t)) return "de";
  if (/\b(hola|buenos d[ií]as|gracias|cita|quisiera|por favor)\b/.test(t)) return "es";
  return fallback;
}

/** Extracts booking fields from free text without a model call where possible. */
export function extractBookingFields(text: string): Partial<Record<"name" | "phone" | "appointmentType" | "preferredTime", string>> {
  const out: Partial<Record<"name" | "phone" | "appointmentType" | "preferredTime", string>> = {};
  const phone = text.match(/(?:\+351\s?)?9[1236]\d[\s-]?\d{3}[\s-]?\d{3}|\+\d{2,3}[\s\d-]{8,14}/);
  if (phone) out.phone = phone[0].replace(/[\s-]/g, "");
  // Prefix is case-insensitive; the name itself must be Capitalised words.
  const prefix = text.match(/(?:chamo-me|o meu nome [eé]|sou (?:o|a)|my name is|i am|i'm)\s+/i);
  if (prefix && prefix.index !== undefined) {
    const rest = text.slice(prefix.index + prefix[0].length);
    const name = rest.match(/^([A-ZÀ-Ý][\p{L}'-]+(?:\s+(?:d[aeo]s?\s+)?[A-ZÀ-Ý][\p{L}'-]+){0,3})/u);
    if (name) out.name = name[1];
  }
  const type = text.match(/\b(limpeza|higieniza[cç][aã]o|check-?up|primeira consulta|avalia[cç][aã]o|ortodontia|implante|branqueamento|fisioterapia|cleaning|first visit|consultation|whitening|physiotherapy)\b/i);
  if (type) out.appointmentType = type[1]!.toLowerCase();
  // \b is ASCII-only in JS; use Unicode-aware boundaries so "amanhã" / "sábado" match.
  const time = text.match(/(?<!\p{L})((segunda|terça|terca|quarta|quinta|sexta|sábado|sabado)(-feira)?|amanhã|amanha|hoje|monday|tuesday|wednesday|thursday|friday|saturday|tomorrow|today)(?!\p{L})[^.,;!?]*/iu)
    ?? text.match(/(?<!\p{L})(\d{1,2}[h:]\d{0,2}|de manhã|de manha|à tarde|a tarde|morning|afternoon)(?!\p{L})[^.,;!?]*/iu);
  if (time) out.preferredTime = time[0].trim();
  return out;
}

const ASK: Record<Language, Record<string, string>> = {
  "pt-PT": { name: "o seu nome", phone: "um número de telemóvel", appointmentType: "o tipo de consulta", preferredTime: "o dia e a hora que prefere" },
  en: { name: "your name", phone: "a mobile number", appointmentType: "the type of appointment", preferredTime: "your preferred day and time" },
  fr: { name: "votre nom", phone: "un numéro de portable", appointmentType: "le type de rendez-vous", preferredTime: "le jour et l'heure souhaités" },
  de: { name: "Ihren Namen", phone: "eine Handynummer", appointmentType: "die Art des Termins", preferredTime: "Ihren Wunschtermin" },
  es: { name: "su nombre", phone: "un número de móvil", appointmentType: "el tipo de cita", preferredTime: "el día y hora que prefiere" },
  it: { name: "il suo nome", phone: "un numero di cellulare", appointmentType: "il tipo di visita", preferredTime: "giorno e ora preferiti" },
};

const ASK_PREFIX: Record<Language, string> = {
  "pt-PT": "Para marcar, diga-me", en: "To book, I need", fr: "Pour réserver, j'ai besoin de",
  de: "Für die Buchung brauche ich", es: "Para reservar necesito", it: "Per prenotare mi serve",
};
const NO_HEALTH: Record<Language, string> = {
  "pt-PT": "Por favor não envie detalhes de saúde por aqui.", en: "Please don't send health details here.",
  fr: "Merci de ne pas envoyer d'informations médicales ici.", de: "Bitte senden Sie hier keine Gesundheitsdaten.",
  es: "Por favor no envíe datos de salud por aquí.", it: "Per favore non invii dati sanitari qui.",
};
const HANDOVER_MSG: Record<Language, string> = {
  "pt-PT": "Vou passar a um colega da receção, que responde em breve.", en: "I'm passing you to a colleague at reception, who will reply shortly.",
  fr: "Je transmets à un collègue de l'accueil, qui vous répondra rapidement.", de: "Ich leite Sie an einen Kollegen am Empfang weiter.",
  es: "Le paso con un compañero de recepción, que le responderá en breve.", it: "La passo a un collega della reception.",
};
const BOOKING_RECEIVED: Record<Language, string> = {
  "pt-PT": "Obrigado! Recebi o pedido e confirmo a marcação em breve.", en: "Thank you! I've received your request and will confirm the booking shortly.",
  fr: "Merci ! Demande reçue, je confirme très vite.", de: "Danke! Anfrage erhalten, ich bestätige in Kürze.",
  es: "¡Gracias! Solicitud recibida, confirmo en breve.", it: "Grazie! Richiesta ricevuta, confermo a breve.",
};

export interface BookingState {
  fields: Partial<Record<"name" | "phone" | "appointmentType" | "preferredTime", string>>;
  active: boolean;
}

/** Agent messages that close a booking flow (confirmation or "request received"). */
const BOOKING_CLOSED = /Marca[cç][aã]o registada|Recebi o pedido|received your request|Booking (registered|confirmed)|Demande re[cç]ue|Anfrage erhalten|Solicitud recibida|Richiesta ricevuta/i;

/**
 * Booking state lives in the conversation; this keeps the agent stateless.
 * A flow starts on booking intent and ends when the agent confirms the booking,
 * so later questions ("what time on Saturday?") are not treated as new bookings.
 */
export function bookingStateFrom(history: { author: string; text: string }[]): BookingState {
  let st: BookingState = { fields: {}, active: false };
  for (const m of history) {
    if (m.author !== "contact") {
      if (BOOKING_CLOSED.test(m.text)) st = { fields: {}, active: false };
      continue;
    }
    if (BOOKING_INTENT.test(m.text) && !INFO_QUESTION.test(m.text)) st.active = true;
    if (st.active) Object.assign(st.fields, Object.fromEntries(Object.entries(extractBookingFields(m.text)).filter(([, v]) => v)));
  }
  return st;
}

export async function handlePatientMessage(
  deps: { tenant: Tenant; store: Store; models: ModelClient; executor: Executor },
  msg: InboundMessage,
): Promise<FrontDeskReply> {
  const { tenant, store } = deps;
  const run = new AgentRun(tenant, store, deps.models, deps.executor, `inbound:${msg.channel}`);
  const lang = msg.language ?? detectLanguage(msg.text, tenant.locale);
  const prior = store.conversation(tenant.id, msg.conversationId);
  store.addMessage({ tenantId: tenant.id, conversationId: msg.conversationId, channel: msg.channel, direction: "in", author: "contact", text: msg.text });

  const replies: string[] = [];
  if (prior.length === 0) replies.push(aiDisclosure(lang, tenant.name));

  const say = (t: string) => {
    replies.push(t);
  };
  const finish = (outcome: FrontDeskReply["outcome"]) => {
    for (const r of replies) {
      store.addMessage({ tenantId: tenant.id, conversationId: msg.conversationId, channel: msg.channel, direction: "out", author: "agent", text: r });
    }
    run.finish({ outcome });
    return { replies, outcome, runId: run.id };
  };

  // 2. Safety redirect — fixed text, no model, no assessment.
  const safety = healthSafetyCheck(msg.text, lang);
  if (safety.kind === "emergency") {
    run.log("safety", { kind: "emergency_redirect" });
    run.handover(msg.conversationId, "possible_emergency", "Safety redirect sent (112). Contact the patient now.", true);
    say(safety.reply);
    return finish("emergency");
  }
  // 3. Clinical question -> staff.
  if (safety.kind === "clinical") {
    run.log("safety", { kind: "clinical_redirect" });
    run.handover(msg.conversationId, "clinical_question", "Patient asked a clinical question. A clinician should reply.");
    say(safety.reply);
    return finish("clinical_handover");
  }
  // Human request / complaint -> staff.
  if (HUMAN_REQUEST.test(msg.text) || COMPLAINT.test(msg.text)) {
    const reason = COMPLAINT.test(msg.text) ? "complaint" : "asked_for_human";
    run.handover(msg.conversationId, reason, `Patient: "${msg.text.slice(0, 200)}"`, reason === "complaint");
    say(HANDOVER_MSG[lang]);
    return finish("handover");
  }

  // 4. Booking flow
  const state = bookingStateFrom([...prior, { author: "contact", text: msg.text }]);
  if (state.active) {
    run.step("booking", { have: Object.keys(state.fields) });
    const missing = (["name", "phone", "appointmentType", "preferredTime"] as const).filter((f) => !state.fields[f]);
    if (missing.length > 0) {
      const list = missing.map((f) => ASK[lang][f]);
      const joined = list.length > 1 ? `${list.slice(0, -1).join(", ")} ${lang === "pt-PT" ? "e" : lang === "en" ? "and" : "+"} ${list.at(-1)}` : list[0];
      say(`${ASK_PREFIX[lang]} ${joined}. ${prior.length === 0 ? NO_HEALTH[lang] : ""}`.trim());
      return finish("booking_in_progress");
    }
    const outcome = await run.propose({
      kind: "book_appointment",
      tenantId: tenant.id,
      channel: msg.channel,
      summary: `Book ${state.fields.appointmentType} for ${state.fields.name} (${state.fields.preferredTime})`,
      payload: { ...state.fields, conversationId: msg.conversationId, contact: msg.from },
    });
    say(outcome.status === "done" ? String(outcome.result.confirmation ?? BOOKING_RECEIVED[lang]) : BOOKING_RECEIVED[lang]);
    return finish(outcome.status === "done" ? "booked" : "booking_pending");
  }

  // 5. Answer from approved knowledge only.
  const hits = searchKnowledge(store.approvedKnowledge(tenant.id), msg.text);
  if (hits.length === 0) {
    run.handover(msg.conversationId, "not_in_knowledge", `Unanswered question: "${msg.text.slice(0, 200)}"`);
    say(HANDOVER_MSG[lang]);
    return finish("handover");
  }

  const res = await run.llm(
    { task: "converse", dataClass: "health", language: lang },
    [
      {
        role: "system",
        content:
          `You are the virtual receptionist of ${tenant.name}, a private clinic in Portugal. ` +
          `Reply in ${lang === "pt-PT" ? "European Portuguese (PT-PT, not Brazilian)" : lang}. ` +
          `Use ONLY the facts in KNOWLEDGE. If the answer is not there, reply exactly HANDOVER. ` +
          `Never give medical advice, never diagnose, never comment on symptoms or treatments. ` +
          `Max 3 short sentences. No emoji.\n\nKNOWLEDGE:\n${knowledgeBlock(hits)}`,
      },
      ...prior.slice(-6).map((m) => ({ role: m.author === "contact" ? ("user" as const) : ("assistant" as const), content: m.text })),
      { role: "user", content: msg.text },
    ],
  );

  const text = res.text.trim();
  if (text === "HANDOVER" || text.length === 0 || looksLikeMedicalAdvice(text)) {
    if (looksLikeMedicalAdvice(text)) run.log("safety", { kind: "output_blocked_medical_advice" });
    run.handover(msg.conversationId, "not_in_knowledge", `Unanswered question: "${msg.text.slice(0, 200)}"`);
    say(HANDOVER_MSG[lang]);
    return finish("handover");
  }

  const out = await run.propose({
    kind: "reply_faq", tenantId: tenant.id, channel: msg.channel, summary: text.slice(0, 140),
    payload: { text, conversationId: msg.conversationId }, fromApprovedKnowledge: true,
  });
  if (out.status === "pending_approval") return finish("pending_approval");
  say(text);
  return finish("answered");
}
