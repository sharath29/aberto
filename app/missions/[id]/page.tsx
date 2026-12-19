import { MissionRoom } from "@/components/room/MissionRoom";
import { Shell } from "@/components/ui/Shell";

export default async function MissionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Shell wide room>
      <MissionRoom id={id} />
    </Shell>
  );
}
