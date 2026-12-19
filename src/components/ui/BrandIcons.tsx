/** The Gmail and LinkedIn marks, in their own colours, for the actions that happen on those channels. */

export function GmailIcon({ size = 20 }: { size?: number; weight?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path fill="#4285F4" d="M1.636 21.002h3.819V11.73L0 7.638v11.728c0 .904.732 1.636 1.636 1.636z" />
      <path fill="#34A853" d="M18.545 21.002h3.819c.904 0 1.636-.732 1.636-1.636V7.638l-5.455 4.092z" />
      <path fill="#FBBC04" d="M18.545 4.64v7.09L24 7.638V5.457c0-2.023-2.309-3.178-3.927-1.964z" />
      <path fill="#EA4335" d="M5.455 11.73V4.64L12 9.548l6.545-4.91v7.09L12 16.64z" />
      <path fill="#C5221F" d="M0 5.457v2.181l5.455 4.092V4.64L3.927 3.493C2.309 2.28 0 3.434 0 5.457z" />
    </svg>
  );
}

export function LinkedInIcon({ size = 20 }: { size?: number; weight?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path fill="#0A66C2" d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 0 1-2.063-2.065 2.064 2.064 0 1 1 2.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0z" />
    </svg>
  );
}
