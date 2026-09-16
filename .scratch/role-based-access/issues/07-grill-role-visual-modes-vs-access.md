# Grill role visual modes vs access boundaries

Type: grilling
Status: resolved
Blocked by: 01

## Question

Should each role get a visually distinct "mode" (per the open question from the design pass), and if so, is that purely visual or should it map to anything access-related?

## Answer

### Decision: Cosmetic Persona Switcher (Option B)

1. **Cosmetic Only (No Security Demotion)**:
   - Visual role modes are **purely cosmetic**. Toggling between views changes only presentation and declutters the screen (e.g. personal "My Workspace" vs management "Approvals & Team Roster" / "Admin Hub").
   - Session tokens and backend permissions remain completely unchanged; RLS policies and server functions always evaluate the user's maximal granted role in `user_roles`.
2. **Universal Hero Retention**:
   - The universal 1-tap check-in hero remains present across all views when today is un-marked.
3. **Redesign Guidance**:
   - Header badge/indicator will reflect the active viewing context (e.g. "Employee View" vs "Lead View"), giving clarity without introducing stateful permission complexity.
