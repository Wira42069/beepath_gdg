import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { RoleMap } from '@/components/RoleMap';
import { current } from '@/lib/data';
import { stageHref } from '@/lib/links';
import { getSkillCounts } from '@/lib/repo';
import { findRole } from '@/lib/roles';

type Props = { params: Promise<{ roleId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const role = findRole((await params).roleId);
  return { title: role ? `${role.name} · BeePath` : 'BeePath' };
}

export default async function RolePage({ params, searchParams }: Props) {
  const role = findRole((await params).roleId);
  if (!role || role.status !== 'available') {
    return (
      <div className="state">
        <h1>That role isn&apos;t available yet</h1>
        <p><Link href="/">Back to all roles</Link></p>
      </div>
    );
  }
  // Old links opened a stage in a side panel: /role/frontend?skill=fe-css
  const old = (await searchParams).skill;
  const skillId = Array.isArray(old) ? old[0] : old;
  if (skillId && role.skills.some((s) => s.id === skillId)) redirect(stageHref(role.id, skillId));

  const { db, dataset } = await current();
  const counts = await getSkillCounts(db, dataset, role.skills.map((s) => s.id));
  return <RoleMap role={role} counts={counts} />;
}
