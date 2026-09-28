## Question

How do we verify **API contracts for exposed endpoints: payslip retrieval, leave request submission/approval, attendance view, profile updates**?

**Acceptance criteria to verify**:

- Each endpoint has defined request/response schema (OpenAPI/TypeBox/Zod)
- Versioning strategy (URL version? header? none?)
- Authentication: Supabase JWT + RLS (no separate API keys)
- Rate limiting / abuse protection
- Error response format consistency
- Mobile app consumes same contracts (no drift)

**Verification approach needed**:

- Find API route files: `src/routes/api/**`
- Check for schema validation (Zod/TypeBox)
- Compare with mobile app client code (if in repo)
- Test each endpoint: auth, validation, success, error cases
- Document contract in `reviews/api-contracts.md` as artifact
