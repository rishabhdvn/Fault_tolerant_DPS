# Fault-Tolerant Data Processing System

## How to Run
1. Install dependencies: `npm install`
2. Start server: `node server.js`
3. Open Dashboard: `http://localhost:8080` (or 3000)

## Design Decisions

### 1. What assumptions did you make?
* **Uniqueness:** I assume that if `client_id`, `metric`, `amount`, and `timestamp` are identical, it is a duplicate event (retry).
* **Data Validity:** Missing amounts default to `0` to preserve the event record without corrupting sums. Invalid timestamps default to the current server time.
* **Architecture:** I chose a monolithic Node.js design with a local SQLite database to meet the "No Docker/Microservices" constraint while ensuring ACID compliance.

### 2. How does your system prevent double counting?
I implemented a **Content-Addressable Idempotency** strategy:
1.  Incoming JSON is normalized (types corrected, fields trimmed).
2.  A SHA-256 hash is generated from the content (`client|metric|amount|time`).
3.  This hash is checked against a `processed_hashes` index.
4.  If the hash exists, the system immediately rejects the request with `200 OK (Ignored)`, preventing the aggregation logic from running twice.

### 3. What happens if the database fails mid-request?
The system uses **Atomic Transactions** (SQLite `transaction()`):
* The "Hash Insertion", "Event Logging", and "Aggregation Update" all happen within a single atomic block.
* If the database fails (or the "Simulate Failure" error is thrown), the database engine automatically **rolls back** the entire transaction.
* This ensures the system never saves a hash without the data, nor data without the aggregate update.

### 4. What would break first at scale?
* **Write Locking:** SQLite allows only one writer at a time. High concurrent write traffic would eventually cause "Database Locked" errors.
* **Storage Size:** The `processed_hashes` table grows indefinitely. At scale, this would require a Time-To-Live (TTL) strategy (e.g., using Redis) to expire old idempotency keys.
