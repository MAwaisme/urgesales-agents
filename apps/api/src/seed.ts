import { SqliteStore } from "./db.ts";
import { hashPassword } from "./auth.ts";

/**
 * Demo data: one clinic (Health Pack) and one furniture manufacturer (Export Pack).
 * Logins:
 *   clinica@demo.urgesales.com  / demo-password-123
 *   export@demo.urgesales.com   / demo-password-123
 */
const store = new SqliteStore(process.env.DATABASE_PATH ?? "./data/urgesales.db");
const pw = hashPassword("demo-password-123");

if (!store.userByEmail("clinica@demo.urgesales.com")) {
  const clinic = store.createTenant({
    id: "demo-clinic", name: "Clínica Dentária Sorriso Porto", nif: "503504564", pack: "health", plan: "clinic", locale: "pt-PT",
    dataClassCeiling: "health", approvalPolicy: { preset: "auto_within_limits", dailySendCap: 200, maxDiscountPct: 0 }, monthlyAiBudgetEur: 15,
    settings: { counselVerifiedCountries: [] },
  });
  store.createUser({ id: "user-demo-clinic-owner", tenantId: clinic.id, email: "clinica@demo.urgesales.com", name: "Dra. Marta Lopes", role: "owner", passwordHash: pw });
  const k = (kind: "faq" | "hours" | "price" | "policy" | "service", question: string, content: string) =>
    store.upsertKnowledge({ tenantId: clinic.id, kind, question, content, approved: true });
  k("hours", "Horário de funcionamento", "Abrimos de segunda a sexta das 9h às 19h30 e ao sábado das 9h às 13h. Fechados ao domingo e feriados.");
  k("policy", "Morada e estacionamento", "Estamos na Rua de Santa Catarina 100, Porto. Há parque de estacionamento pago a 2 minutos (Parque Batalha).");
  k("policy", "Seguros e subsistemas aceites", "Aceitamos Médis, Multicare, AdvanceCare e SAMS. Não temos acordo com a ADSE.");
  k("price", "Preço da primeira consulta", "A primeira consulta de avaliação custa 40 euros e inclui plano de tratamento.");
  k("price", "Preço da limpeza / higienização", "A higienização oral custa 55 euros.");
  k("service", "Serviços disponíveis", "Medicina dentária geral, higienização, ortodontia, implantes, branqueamento e odontopediatria.");
  k("policy", "Política de cancelamento", "Pedimos que desmarque com pelo menos 24 horas de antecedência.");
  k("faq", "Falam inglês? English spoken?", "Sim, a equipa fala português e inglês. Yes, our team speaks English.");
  store.upsertKnowledge({ tenantId: clinic.id, kind: "price", question: "Preço implante (rascunho)", content: "Implante a partir de 900 euros.", approved: false });
}

if (!store.userByEmail("export@demo.urgesales.com")) {
  const exp = store.createTenant({
    id: "demo-export", name: "Móveis Ferreira Lda", nif: "509442013", pack: "export", plan: "growth", locale: "pt-PT",
    dataClassCeiling: "personal", approvalPolicy: { preset: "auto_faq", dailySendCap: 40, maxDiscountPct: 0 }, monthlyAiBudgetEur: 60,
    settings: { counselVerifiedCountries: ["FR", "GB"] },
  });
  store.createUser({ id: "user-demo-export-owner", tenantId: exp.id, email: "export@demo.urgesales.com", name: "Rui Ferreira", role: "owner", passwordHash: pw });
  store.upsertKnowledge({ tenantId: exp.id, kind: "product", question: "Product range", content: "Solid oak and walnut dining tables, chairs and sideboards, made in Paços de Ferreira. FSC-certified wood.", approved: true });
  store.upsertKnowledge({ tenantId: exp.id, kind: "policy", question: "Minimum order and lead time", content: "Minimum order is one mixed 40ft container. Lead time is 6 to 8 weeks.", approved: true });
  store.upsertKnowledge({ tenantId: exp.id, kind: "policy", question: "Private label", content: "We produce private label for retail chains.", approved: true });
  const buyers = [
    { company: "Maison Chêne SARL", country: "FR", contactName: "Claire Martin", contactEmail: "claire@maisonchene.example", recipientType: "named_person", source: "maisonchene.example/contact", description: "Importer and distributor of contemporary furniture and dining tables for French retailers." },
    { company: "Oak & Co Ltd", country: "GB", contactName: "James Hall", contactEmail: "james@oakandco.example", recipientType: "named_person", source: "oakandco.example/about", description: "UK wholesale distributor of solid oak furniture, dining chairs and sideboards." },
    { company: "Holz Wohnen GmbH", country: "DE", contactName: "Jonas Weber", contactEmail: "j.weber@holzwohnen.example", recipientType: "named_person", source: "holzwohnen.example/impressum", description: "Großhandel and importer of solid wood dining tables." },
    { company: "Muebles Norte SL", country: "ES", recipientType: "company_generic", contactEmail: "info@mueblesnorte.example", source: "mueblesnorte.example", description: "Spanish furniture retail chain, contemporary dining." },
    { company: "Dutch Living BV", country: "NL", recipientType: "company_generic", contactEmail: "sales@dutchliving.example", source: "dutchliving.example", description: "Importer of contemporary furniture for Benelux retailers." },
    { company: "Lighting World Inc", country: "US", recipientType: "company_generic", contactEmail: "hello@lightingworld.example", source: "lightingworld.example", description: "Lamps and lighting retailer." },
  ];
  for (const b of buyers) store.addBuyer(exp.id, b);
  // E3 demo: past customers and fair contacts (dates relative to today so the demo never goes stale).
  const ago = (months: number) => new Date(Date.now() - months * 30.44 * 86_400_000).toISOString().slice(0, 10);
  const past = [
    { company: "Bois & Maison SAS", country: "FR", contactName: "Sophie Laurent", contactEmail: "sophie@boisetmaison.example", recipientType: "named_person", relationship: "past_customer", lastOrderAt: ago(20), lastOrderSummary: "3 containers of oak dining tables", totalOrders: 6, source: "own customer records" },
    { company: "Eichenhaus GmbH", country: "DE", contactName: "Markus Braun", contactEmail: "m.braun@eichenhaus.example", recipientType: "named_person", relationship: "past_customer", lastOrderAt: ago(15), lastOrderSummary: "walnut sideboards", totalOrders: 3, source: "own customer records" },
    { company: "Casa Robledo SL", country: "ES", contactName: "Lucía Gómez", contactEmail: "lucia@casarobledo.example", recipientType: "named_person", relationship: "quote_no_order", lastOrderAt: ago(9), lastOrderSummary: "quote for 200 oak chairs", totalOrders: 0, source: "quote request by email" },
    { company: "Arredo Nord Srl", country: "IT", contactName: "Paolo Ricci", contactEmail: "p.ricci@arredonord.example", recipientType: "named_person", relationship: "fair_contact", lastOrderAt: ago(8), lastOrderSummary: "met at Maison&Objet", totalOrders: 0, source: "Maison&Objet Paris, business card" },
    { company: "Eiken Wonen BV", country: "NL", contactName: "Erik de Vries", contactEmail: "erik@eikenwonen.example", recipientType: "named_person", relationship: "past_customer", lastOrderAt: ago(40), lastOrderSummary: "1 container of dining sets", totalOrders: 1, source: "own customer records" },
    { company: "Home Republic Ltd", country: "GB", contactName: "Amy Clarke", contactEmail: "amy@homerepublic.example", recipientType: "named_person", relationship: "customer", lastOrderAt: ago(3), lastOrderSummary: "2 containers this year", totalOrders: 8, source: "own customer records" },
  ];
  for (const b of past) store.addBuyer(exp.id, { ...b, stage: "past" });
}

console.log("Seeded demo tenants. Logins: clinica@demo.urgesales.com / export@demo.urgesales.com, password demo-password-123");
