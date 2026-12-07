import { EchoEntityIcon } from "@/core/icons/echo-entity-icon";

export function SkillIcon({
  id,
  name,
  category,
  description,
  tags = [],
}: {
  id?: string | null;
  name: string;
  category?: string | null;
  description?: string | null;
  tags?: string[];
}) {
  return (
    <EchoEntityIcon
      id={id ?? name}
      name={name}
      category={category}
      description={description}
      tags={tags}
      kind="skill"
      appearance="rich"
      size="lg"
    />
  );
}
