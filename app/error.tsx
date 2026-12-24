"use client";

import { useEffect } from "react";
import Link from "next/link";
import { ghostButton, outlineButton, primaryButton } from "@/components/form-styles";
import { MessagePage } from "@/components/ui/message-page";
import { describeError, reportClientError } from "@/lib/client-log";

export default function PageError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    const { message, details } = describeError(error);
    reportClientError({ kind: "boundary", message, details: { ...details, digest: error.digest } });
  }, [error]);
  return <MessagePage title="This page couldn’t load" actions={<>
    <button type="button" onClick={retry} className={primaryButton}>Try again</button>
    <Link href="/?home=1" className={outlineButton}>Go to Today</Link>
    <a href="/safe" className={ghostButton}>Safe view</a>
  </>}>Your data is safe.{error.digest && <span className="block text-xs">Reference {error.digest}</span>}</MessagePage>;
}
