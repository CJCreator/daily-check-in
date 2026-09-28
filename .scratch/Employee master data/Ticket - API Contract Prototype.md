# API Contract Prototype

> **Label:** `wayfinder:prototype`  
> **Parent:** Employee Master Data Spec - Wayfinder Map  
> **Status:** Closed ✅ (Delivered: [`.scratch/Employee master data/api-contract.yaml`](api-contract.yaml))

---

## Question

Create OpenAPI 3.0 spec (YAML) for Employee Master Data APIs covering:

- Employee CRUD (create, read, update, soft-delete, list with filters)
- Org structure queries (team members, reporting chain, department tree)
- Salary history (point-in-time, history list, bulk export)
- Tax ID management (add, update, validate, mask)
- Banking details (CRUD with HR-only write, masked read)
- Employment state transitions (trigger, approve, audit)

**Deliverable:**

- `openapi/employee-master-data.yaml` with paths, schemas, security schemes, examples
- Reusable components for common responses (pagination, errors, audit metadata)
- Role-based access annotations (HR/admin, manager, employee)
- Example requests/responses for each endpoint
- Webhook/event schemas for downstream consumers

This prototype enables frontend/backend contract alignment and downstream consumer review.
