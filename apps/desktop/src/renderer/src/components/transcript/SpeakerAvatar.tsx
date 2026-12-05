import * as A from "effect/Array";
import { speakerColor, speakerInitials } from "../../lib/transcript-speakers.js";

const AVATAR_SIZE_CLASS = {
  md: "h-8 w-8 text-xs",
  sm: "h-7 w-7 text-[10px]",
  xs: "h-5 w-5 text-[9px]",
} as const;

interface SpeakerAvatarProps {
  current?: boolean | undefined;
  name: string;
  size?: "md" | "sm" | "xs" | undefined;
  sortIndex: number | null;
}

/**
 * Render a colored initials chip for a transcript speaker.
 *
 * **Example** (Render initial letters for a talk)
 *
 * ```ts
 * import { createElement } from "react"
 * import { SpeakerAvatar } from "./SpeakerAvatar.js"
 * export const chip = createElement(SpeakerAvatar, { name: "Pat Lee", sortIndex: 0 })
 * ```
 *
 * @category components
 * @since 0.0.0
 */
export function SpeakerAvatar({ current = false, name, size = "md", sortIndex }: SpeakerAvatarProps) {
  const color = speakerColor(sortIndex);

  return (
    <span
      aria-hidden="true"
      className={A.join(
        [
          "flex shrink-0 items-center justify-center rounded-full font-medium leading-none",
          AVATAR_SIZE_CLASS[size],
          color.avatar,
          ...(current ? [`ring-2 ${color.ring}`] : []),
        ],
        " "
      )}
    >
      {speakerInitials(name)}
    </span>
  );
}
