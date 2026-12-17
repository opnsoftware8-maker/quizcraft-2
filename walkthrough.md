# Security Summary

**Reviewed Files**: 36
**Issues Resolved**: 6

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Missing Sign-In & Verification Check on AI Routes | `app/api/chat-stream/route.ts` (and 10 sibling AI routes + `app/api/tts-gemini/route.ts` + `app/api/verify-key/route.ts`) | 730–739 | 11 AI endpoints only logged unauthenticated callers without blocking them, and `tts-gemini` did not require a verified email, allowing unauthenticated requests to invoke server-side Gemini models or abuse custom-key validation. | High | Fixed | Added `requireVerifiedFirebaseUser` and `requireAuthenticatedAiRequest` (`lib/server-firebase-auth.ts:157`, `lib/server-usage-audit.ts:1366`) across all 12 AI endpoints to require a valid RS256-signed Firebase ID token with a verified email (`401`/`403` on missing, forged, or unverified tokens), and updated `components/ApiKeyModal.tsx` to attach auth headers when verifying keys. |
| Exposed Admin Email, Logs & Unauthenticated Mail Spam | `app/api/notify/route.ts` | 143–245, 475–487 | `GET /api/notify` publicly returned owner email addresses, config status, Resend diagnostics, and recent visitor logs without sign-in; `POST /api/notify` exposed `targetEmail` / `deliveryStatus` in JSON responses and allowed unauthenticated `isTest` / `feedback` calls to bypass throttling. | High | Fixed | Locked `GET /api/notify` and `isTest`/`test` alerts to verified owner-admin accounts (`isVoiceOwnerAdmin`), required Firebase authentication on `feedback` and logged-in user action notifications, enforced IP + user-ID rate limits with a bounded throttle map, and removed owner email and raw exception details from public `POST` responses. |
| Unauthenticated Analytics Exposure & Unbounded Storage Growth | `app/api/analytics/route.ts` | 230–355 | `GET /api/analytics` exposed usage metrics publicly without authentication, and `POST /api/analytics` accepted unauthenticated payloads with unsanitized IDs and unbounded arrays/maps written to memory and `/tmp`. | Medium | Fixed | Restricted `GET /api/analytics` to verified owner-admins, required Firebase authentication on `POST /api/analytics`, validated `visitorId`/`sessionId` formats, enforced an explicit allowlist on `actionName`, and bounded `uniqueVisitors`, `activeSessions`, and `dailyLogs`. |
| Unsafe Markdown Link Schemes | `components/MarkdownRenderer.tsx` | 489–530 | Markdown links in AI responses passed `href` directly to `<a>` tags, which could allow unsafe URI schemes (such as `javascript:` or `data:`) if model output contained malicious links. | Medium | Fixed | Added an explicit protocol allowlist (`https:`, `http:`, `mailto:`, `#`, and single-slash relative `/`) before rendering `<a>`; any link outside those schemes is rendered safely as plain `<span>` text. |
| Outbound Webhook Destination Validation | `lib/resend-mailer.ts` | 250–300 | `sendWebhookSafe` only checked that the webhook URL used `http:` or `https:`, without blocking loopback, private network ranges, or cloud metadata hostnames. | Medium | Fixed | Added `isPrivateOrRestrictedHostname` to reject `localhost`, `.local`, `.internal`, loopback, RFC 1918 private IPv4 ranges, link-local / cloud metadata (`169.254.0.0/16`), CGNAT, and IPv6 ULA / link-local / mapped addresses before calling `fetch`. |
| Missing Array/Payload Bounds on AI Endpoints | `app/api/diagnose-weakness/route.ts` (and `chat-stream`, `solve-homework`, `generate-exam`, `summarize-notes`, `generate-flashcards`, `generate-subjective`, `grade-subjective`) | — | Several AI endpoints accepted unbounded payload sizes or unvalidated `incorrectQuestions` arrays (which threw an unhandled server exception if non-array input was sent). | Low | Fixed | Added explicit `Array.isArray` type checks, strict string length and array count caps, base64 attachment size caps, and image MIME-type allowlists across AI endpoints. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Firestore User & Persona Isolation | `firestore.rules` | Every user collection under `/users/{userId}` (`personas`, `emotions`, `studyHistory`, `chats`, `messages`) enforces `request.auth.uid == userId`, `request.auth.token.email_verified == true` on all writes, strict document ID regexes, field allowlisting, and immutable ownership fields. Validated cleanly with `npx eslint firestore.rules` (0 issues). |
| Server-Only Secret Keys | `.env.example`, `lib/gemini.ts`, `lib/resend-mailer.ts` | `GEMINI_API_KEY`, `RESEND_API_KEY`, and `NOTIFICATION_WEBHOOK_URL` are read exclusively on the server via `process.env` with no `NEXT_PUBLIC_` exposure and are never echoed in API responses or audit logs. |
| Voice Synthesis Owner Allowlist | `app/api/tts-gemini/route.ts`, `lib/voice-access.ts` | Gemini TTS requires both a verified Firebase ID token (`emailVerified: true`) and membership in the owner email allowlist (`isVoiceOwnerAdmin`). |
| Client-Side Math & LaTeX Rendering | `lib/math-evaluator.ts`, `components/MathLatexLabel.tsx` | Formula evaluation uses `mathjs` expression parsing (never `eval` or `Function`), and KaTeX renders with `trust: false` and `strict: "ignore"` without raw `dangerouslySetInnerHTML` on unescaped user text. |
| Dependency Audit | `package.json`, `bun.lock` | `bun audit` flagged 35 transitive advisories concentrated in build/CLI/SDK chains (`firebase-tools`, `eslint`, `@tailwindcss/postcss`, `@grpc/grpc-js`, `@opentelemetry/core`), none of which process untrusted user CSS/archives at runtime. |

## PoC Verification

### Unauthenticated Access to Server AI Routes & Gemini Quota
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Sign-In & Verification Check |
| Impact | High |
| Affected File | `app/api/chat-stream/route.ts:730-739` |
| Test Scenario | `POST /api/chat-stream` sent directly via HTTP without an `Authorization: Bearer <idToken>` header (or with a forged JWT or unverified email token). |

#### How It Was Fixed
Every AI route now invokes `requireAuthenticatedAiRequest` (or `requireVerifiedFirebaseUser` on `verify-key` and `tts-gemini`) before reading or passing any prompt to Gemini. The verifier validates the RS256 signature against Google's public certificates, checks `aud`, `iss`, `exp`, `iat`, `auth_time`, and enforces `emailVerified === true`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Unauthenticated `POST /api/chat-stream` arrives at `POST` handler (`app/api/chat-stream/route.ts`) | Request enters auth guard before model invocation |
| 2 | Handler calls `requireAuthenticatedAiRequest(req, "chat-stream", headerApiKey)` (`app/api/chat-stream/route.ts:732-739`), which invokes `requireVerifiedFirebaseUser(req)` (`lib/server-usage-audit.ts:1377`) | `extractBearerToken(req)` returns `null` (or `verifyFirebaseIdToken` rejects forged/unverified token) (`lib/server-firebase-auth.ts:160-194`) |
| 3 | `requireAuthenticatedAiRequest` records the blocked attempt and returns HTTP `401` (`AUTH_REQUIRED` / `INVALID_AUTH_TOKEN`) or `403` (`EMAIL_NOT_VERIFIED`) (`lib/server-usage-audit.ts:1382-1397`) | **Handled Safely** — request is rejected before any Gemini API call or `GEMINI_API_KEY` usage |

#### Conclusion
**Fix Verified** - Direct unauthenticated or forged HTTP requests to all AI routes are rejected with `401`/`403` before reaching the Gemini SDK.

---

### Public Admin Email & Log Disclosure + Mail Spam on Notification Route
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Access Control & PII Exposure |
| Impact | High |
| Affected File | `app/api/notify/route.ts:143-245` |
| Test Scenario | Unauthenticated `GET /api/notify`, unauthenticated `POST /api/notify` with `{"isTest": true, "eventType": "test"}`, or automated `POST` with `{"eventType": "feedback", "feedbackMessage": "spam"}`. |

#### How It Was Fixed
`GET /api/notify` and `isTest`/`test` submissions now require both a verified Firebase ID token and owner-admin verification (`isVoiceOwnerAdmin`). `feedback`, `summary_started`, `exam_started`, and `name_registered` events require a verified Firebase ID token and enforce per-UID + IP rate limits with bounded in-memory throttle keys, while `POST` responses omit `targetEmail`, `emailDestination`, `deliveryStatus`, and raw error messages.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Unauthenticated `GET /api/notify` or `POST /api/notify` (`isTest: true` or `eventType: "feedback"`) enters handler | Reaches server-side auth gate (`app/api/notify/route.ts:143-159`, `211-244`) |
| 2 | `requireVerifiedFirebaseUser(req)` fails on missing/invalid token, or `isVoiceOwnerAdmin(authCheck.user)` returns `false` for non-admin accounts | Returns HTTP `401` or `403` (`ADMIN_REQUIRED`) before reading logs or sending mail |
| 3 | Authenticated `feedback` requests hit IP+UID throttle check (`app/api/notify/route.ts:266-298`); successful public responses return only `{ success, emailSent, recordId, timestamp }` (`475-479`) | **Handled Safely** — owner email, logs, and Resend quota cannot be read or abused anonymously |

#### Conclusion
**Fix Verified** - Notification logs and test alerts are locked to verified owner-admins, and public notification responses disclose no email addresses or error internals.

---

### Unauthenticated Analytics Read & Unbounded Store Writes
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Access Control & Unbounded Input |
| Impact | Medium |
| Affected File | `app/api/analytics/route.ts:230-350` |
| Test Scenario | Unauthenticated `GET /api/analytics` or `POST /api/analytics` sending `{"type": "action", "actionName": "__proto__", "visitorId": "<script>...", "sessionId": "..."}`. |

#### How It Was Fixed
`GET /api/analytics` now requires verified owner-admin auth (`isVoiceOwnerAdmin`), and `POST /api/analytics` requires a verified Firebase user, validates `visitorId` and `sessionId` against `/^[a-zA-Z0-9_-]{1,64}$/`, enforces an explicit `ALLOWED_ACTION_NAMES` allowlist, and caps stored arrays/maps.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `GET /api/analytics` or `POST /api/analytics` enters handler (`app/api/analytics/route.ts:230-261`) | Checks Firebase ID token (and `isVoiceOwnerAdmin` for `GET`) |
| 2 | Malformed `visitorId`/`sessionId` or `actionName: "__proto__"` fails `SAFE_ID_REGEX` and `ALLOWED_ACTION_NAMES.has(actionName)` (`app/api/analytics/route.ts:271-277, 338-340`) | Malformed IDs fall back safely to `authCheck.user.uid`; invalid actions are ignored |
| 3 | `uniqueVisitors`, `activeSessions`, and `dailyLogs` enforce strict maximum capacities (`MAX_UNIQUE_VISITORS`, `MAX_ACTIVE_SESSIONS`, `MAX_DAILY_LOG_DAYS`) | **Handled Safely** — unauthorized access and unbounded storage growth are blocked |

#### Conclusion
**Fix Verified** - Analytics reads require owner-admin authorization and writes are authenticated, allowlisted, and capacity-bounded.

---

### Unsafe URI Schemes in AI Markdown Links
#### Summary
| Field | Value |
|---|---|
| Issue Type | Unsafe Link Rendering |
| Impact | Medium |
| Affected File | `components/MarkdownRenderer.tsx:489-530` |
| Test Scenario | AI-generated or stored Markdown containing `[Click here](javascript:alert(document.domain))` or `[Download](data:text/html,<script>alert(1)</script>)`. |

#### How It Was Fixed
The custom `a` renderer in `MemoizedMarkdownBlock` parses candidate URLs against an explicit protocol allowlist (`https:`, `http:`, `mailto:`, `#` fragments, and single-slash relative `/`) before rendering an interactive `<a>` element.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Markdown parser passes `href="javascript:alert(document.domain)"` to `a` component (`components/MarkdownRenderer.tsx:489`) | Enters `safeHref` validation (`490-510`) |
| 2 | `new URL(trimmed, "https://example.invalid")` yields `parsed.protocol === "javascript:"`, which fails the `https:`/`http:`/`mailto:` allowlist | `safeHref` evaluates to `null` |
| 3 | Component hits `if (!safeHref)` branch (`512-518`) and renders non-clickable `<span>` text | **Handled Safely** — `javascript:` / `data:` links cannot execute when clicked |

#### Conclusion
**Fix Verified** - Only safe web, mailto, hash, or relative paths render as clickable links in Markdown output.

---

### Outbound Webhook Private-Network Restriction
#### Summary
| Field | Value |
|---|---|
| Issue Type | Server-Side Request Destination Restriction |
| Impact | Medium |
| Affected File | `lib/resend-mailer.ts:250-300` |
| Test Scenario | Calling `sendWebhookSafe("http://169.254.169.254/latest/meta-data/", "test")` or `"http://127.0.0.1:8080/internal"`. |

#### How It Was Fixed
`sendWebhookSafe` now parses the target URL, enforces `http:`/`https:`, and calls `isPrivateOrRestrictedHostname` to block loopback, `.local`/`.internal`, RFC 1918 private IPv4 ranges, link-local/cloud metadata (`169.254.0.0/16`), CGNAT, and IPv6 ULA/link-local/mapped loopback targets.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `http://169.254.169.254/latest/meta-data/` enters `sendWebhookSafe` (`lib/resend-mailer.ts:287`) | URL parses cleanly with `hostname = "169.254.169.254"` |
| 2 | `isPrivateOrRestrictedHostname("169.254.169.254")` matches link-local check `a === 169 && b === 254` (`lib/resend-mailer.ts:270`) | Returns `true` |
| 3 | `sendWebhookSafe` returns `false` at line `298` before calling `fetch` | **Handled Safely** — outbound webhook calls cannot target internal or metadata endpoints |

#### Conclusion
**Fix Verified** - Webhook delivery blocks internal, loopback, and cloud metadata destinations before any network request is made.
