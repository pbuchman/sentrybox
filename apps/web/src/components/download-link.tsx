import { useRef, useState, type MouseEvent, type ReactNode } from "react";
import type { DownloadSource } from "../api/client.js";

export function DownloadLink({
  source,
  children,
  className,
  label,
}: {
  readonly source: DownloadSource;
  readonly children: ReactNode;
  readonly className?: string;
  readonly label?: string;
}) {
  const anchor = useRef<HTMLAnchorElement>(null);
  const [error, setError] = useState(false);
  const download = async (event: MouseEvent<HTMLAnchorElement>) => {
    if ("href" in source) return;
    event.preventDefault();
    setError(false);
    try {
      const blob = await source.createBlob();
      if (!anchor.current?.isConnected) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = source.filename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    } catch {
      setError(true);
    }
  };

  return (
    <>
      <a
        ref={anchor}
        title={label}
        href={"href" in source ? source.href : "#"}
        download={"filename" in source ? source.filename : true}
        className={className}
        aria-label={label}
        onClick={(event) => void download(event)}
      >
        {children}
      </a>
      {error ? <span role="alert">Download could not be created.</span> : null}
    </>
  );
}
