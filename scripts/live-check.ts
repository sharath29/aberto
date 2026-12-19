import { searchPeople } from "../src/providers/crustdata";
import { webSearch } from "../src/providers/exa";

const people = await searchPeople({ domain: "stripe.com", seniority: ["Director", "Vice President"], titles: ["engineering"], limit: 3 });
console.log(`crustdata: ${people.length} people`, people.map((p) => `${p.name} (${p.title})`));
const results = await webSearch({ query: "Stripe engineering developer productivity", freshnessDays: 120, numResults: 3 });
console.log(`exa: ${results.length} results`, results.map((r) => r.title));
