import { isAudioMime, imageFormatLabel } from "@/features/media/media-library-model";
import { MusicIcon, PaperclipIcon } from "@/shared/icons/static";
import { cn } from "@skriuw/shared/helpers/cn";

type Props = {
  mimeType: string;
  name: string;
  className?: string;
};

/** Stands in for a picture for files that have nothing to show: documents and audio. */
export function FileTile({ mimeType, name, className }: Props) {
  const Icon = isAudioMime(mimeType) ? MusicIcon : PaperclipIcon;
  return (
    <span
      role="img"
      aria-label={name}
      className={cn(
        "flex flex-col items-center justify-center gap-1 overflow-hidden bg-theme-hover p-2 text-center text-[12px] text-muted-foreground",
        className,
      )}
    >
      <Icon size={20} />
      {imageFormatLabel(mimeType)}
    </span>
  );
}
