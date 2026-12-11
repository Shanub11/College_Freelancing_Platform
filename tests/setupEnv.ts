/**
 * Chat messages are encrypted at rest, so any test that sends or reads one
 * needs a key. Provide a fixed throwaway value when the environment does not
 * already define one, so the suite never depends on a developer's `.env.local`
 * and stored ciphertext stays stable for assertions.
 *
 * A real value, when present, is left untouched.
 */
if (!process.env.MESSAGE_ENCRYPTION_KEY) {
  process.env.MESSAGE_ENCRYPTION_KEY = "a".repeat(64);
}
