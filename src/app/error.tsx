"use client";
import Link from "next/link";
import { useEffect } from "react";

/** A page that throws shows this instead of a blank screen. */
export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Keep the failure in the browser log so a shop computer can report it.
    console.error(error);
  }, [error]);

  return (
    <main className="not-found error-page" role="alert">
      <h1>!</h1>
      <p>
        មានបញ្ហាកើតឡើងក្នុងទំព័រនេះ។ សូមព្យាយាមម្តងទៀត។
        <br />
        Something went wrong on this page. Please try again.
      </p>
      <div className="error-actions">
        <button className="btn btn-primary" onClick={reset} type="button">
          ព្យាយាមម្តងទៀត / Try again
        </button>
        <Link className="btn" href="/">
          Dashboard
        </Link>
      </div>
    </main>
  );
}
