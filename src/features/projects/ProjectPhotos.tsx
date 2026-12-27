import { useEffect, useState, type ClipboardEvent } from "react";
import type { ProjectPhoto } from "@shared/projects";

const imageTypes = ["image/jpeg", "image/png", "image/webp", "image/gif"];

export function pastedImages(event: ClipboardEvent) {
  const { files, items } = event.clipboardData;
  // Browsers may expose the same file through both collections.
  const candidates = files?.length ? Array.from(files)
    : Array.from(items ?? []).filter(item => item.kind === "file").map(item => item.getAsFile());
  const images = candidates.filter((file): file is File => !!file && imageTypes.includes(file.type));
  if (images.length) event.preventDefault();
  return images;
}

export function Photos({ photos, projectId, taskId, target = "main" }: {
  photos?: ProjectPhoto[]; projectId: string; taskId?: string; target?: string;
}) {
  const matching = photos?.filter(photo => photo.target === target);
  if (!matching?.length) return null;
  return <div className="pj-photos">{matching.map(photo => {
    const url = "/api/projects/" + projectId + "/attachments/" + photo.id + (taskId ? "?task=" + taskId : "");
    return <a key={photo.id} href={url} target="_blank" rel="noreferrer" title={photo.name}>
      <img src={url} alt={photo.name} loading="lazy" />
    </a>;
  })}</div>;
}

function Preview({ file, remove }: { file: File; remove: () => void }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const src = URL.createObjectURL(file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
  return <div>
    {url && <img src={url} alt={file.name} />}
    <button type="button" aria-label={file.name + " 첨부 취소"} onClick={remove}>×</button>
  </div>;
}

export function PhotoPicker({ label, files = [], change }: {
  label: string; files?: File[]; change: (files: File[]) => void;
}) {
  return <div className="pj-photos">
    <label className="pj-attach">+ 사진 첨부
      <input type="file" multiple aria-label={label + " 사진 첨부"} accept={imageTypes.join(",")}
        onChange={event => {
          change([...files, ...Array.from(event.currentTarget.files ?? [])]);
          event.currentTarget.value = "";
        }} />
    </label>
    {files.map((file, i) => <Preview key={i} file={file} remove={() => change(files.filter((_, n) => i !== n))} />)}
  </div>;
}
