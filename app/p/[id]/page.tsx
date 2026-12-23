import { notFound, redirect } from "next/navigation";
import { OwnPageSections } from "@/components/customize/page-sections";
import { Page, PageHeader } from "@/components/ui/page";
import { requireWorkspace } from "@/lib/auth";
import { loadCustomization } from "@/lib/customize/store";

type Params = { params: Promise<{ id: string }> };
const ownPage = async ({ params }: Params) => { const { id } = await params; return (await loadCustomization()).document.own.find(page => page.id === id); };

export async function generateMetadata(props: Params) {
  return { title: (await ownPage(props))?.title };
}

export default async function OwnPage(props: Params) {
  let context: Awaited<ReturnType<typeof requireWorkspace>>;
  try { context = await requireWorkspace(); } catch { redirect("/setup"); }
  const page = await ownPage(props);
  if (!page) notFound();
  return <Page><PageHeader path={`/p/${page.id}`} title={page.title} /><OwnPageSections id={page.id} context={context} /></Page>;
}
