import { notFound } from "next/navigation";
import ExhibitRoom from "@/components/ExhibitRoom";
import { exhibits } from "@/content/gallery";

// Every room is built whole ahead of time (the eight slugs are known), so opening or moving to a room never waits
// on the server: no black loading screen while a request comes back, and nothing to get stuck on if it doesn't.
export function generateStaticParams() {
  return exhibits.map((e) => ({ slug: e.slug }));
}

export default async function Page({ params }: PageProps<"/exhibit/[slug]">) {
  const { slug } = await params;
  const i = exhibits.findIndex((e) => e.slug === slug);
  if (i < 0) notFound();
  const n = exhibits.length;
  return <ExhibitRoom exhibit={exhibits[i]} prev={exhibits[(i - 1 + n) % n].slug} next={exhibits[(i + 1) % n].slug} />;
}
