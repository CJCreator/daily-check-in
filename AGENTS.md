> [!IMPORTANT]
> `main` deploys straight to production on Vercel, so keep it in a working state.
> Do not rewrite published history (force push, or rebase/amend/squash pushed commits).
>
> The database is Supabase. Migrations in `drizzle/migrations` are applied by hand with
> `bun run db:migrate:prod`; pushing code never changes the database. Ship code that
> works both before and after its migration runs, or apply the migration first.
