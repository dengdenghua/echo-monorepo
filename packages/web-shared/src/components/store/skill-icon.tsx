import { EchoEntityIcon } from "@/core/icons/echo-entity-icon";

export function SkillIcon({
  name,
  tags = [],
}: {
  name: string;
  tags?: string[];
}) {
  return (
    <EchoEntityIcon id={name} name={name} tags={tags} kind="skill" size="lg" />
  );
}
