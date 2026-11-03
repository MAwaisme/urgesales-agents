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
}

console.log("Seeded demo tenants. Logins: clinica@demo.urgesales.com / export@demo.urgesales.com, password demo-password-123");
