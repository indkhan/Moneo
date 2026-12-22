import type { OpenProposal } from "@/lib/ai/open-proposals";

export function groupRepeats(proposals: OpenProposal[]) {
  const groups = new Map<string, OpenProposal[]>();
  for (const proposal of proposals) {
    const key = proposal.kind === "transaction_create" ? `${proposal.title}|${proposal.detail}` : proposal.id;
    groups.set(key, [...(groups.get(key) ?? []), proposal]);
  }
  return [...groups.values()];
}
