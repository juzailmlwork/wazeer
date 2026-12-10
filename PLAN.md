# Wazeer — what the app does

A reference to the app as it stands: the tabs, who can do what, the data behind them and the
API. Setup and deployment are in [README.md](README.md); the documents in [docs/](docs/) go
deeper on approvals, sign-in, the ledgers, backups and the database.

## Roles

There are two roles, set per user on the Users tab.

| | Super admin | Normal admin |
|---|---|---|
| Add records | yes | yes |
| Approve, reject and delete records | yes | no |
| P/L, Stock, Users and Settings tabs | yes | hidden |
| Their own entries | approved as saved | **pending** until a super admin decides |

Every route checks the role itself; there is no separate permissions layer. The account is
reloaded from the database on every request, so deleting a user or changing their role takes
effect immediately, not when their sign-in expires. A password a super admin sets for someone
else works once, for that person to choose their own. See [docs/AUTH.md](docs/AUTH.md).

## Yards

Purchases, sales, expenses, income and salary entries each belong to a yard: **hospital** or
**nayawala**. Records from before yards existed count as hospital. P/L, Stock and the lists
can be filtered by yard.

## Approval

Purchases, sales, expenses, income and salary entries share one approval flow.

- A normal admin's entry starts **pending**; a super admin's is **approved** as it is saved.
- A super admin can **approve** or **reject** one record, or approve every pending record in
  the list on screen at once.
- **Rejected** records stay in the list, can be approved again, and can be deleted by a super
  admin. They do not count towards any total, P/L, Stock or report.
- Pending records **do** count until they are decided.

Details in [docs/APPROVALS.md](docs/APPROVALS.md).

## Dates

Where someone picks the date of a purchase, sale, expense or income, that date is stored in
`createdAt`, which every filter and report reads. The moment the row was actually typed in is
kept separately in `recordedAt`, and the lists show both, with a dot when they fall on
different days. Salary keeps its work day in `date`, so its `createdAt` is already the entry
time.

## Tabs

| Tab | Who | What it does |
|---|---|---|
| **Buy** | all | Tap a material, enter the weight, and the price comes from its buying rate; the total can be changed. Several materials make one purchase, with an optional supplier, a date and a yard. |
| **Sell** | all | The same for sales, at the selling rate, with an optional customer. |
| **Purchases** | all | Every purchase, filtered by period, supplier, material, yard and status. Approve and reject, PDF and item-wise PDF. |
| **Sales** | all | The same for sales. |
| **Expenses** | all | Expenses with an optional description, amount, tags, date and yard. Tag-wise PDF. |
| **Income** | all | The same for income, with its own tags. |
| **P/L** | super admin | Sales + income − purchases − expenses − salaries, for today, this month or a chosen range, by yard. PDF. |
| **Items** | all | The materials: name, buying and selling price per kg, unit. |
| **Suppliers** | all | Name and phone. |
| **Customers** | all | Name and phone, both unique. |
| **Salary** | all | Pick or create an employee and add entries: date, yard, **number of days** (whole days) and amount. Monthly view and PDFs. Super admins see every pending entry, across all employees and months, at the top. |
| **Stock** | super admin | Per material per month: opening stock, purchases, sales, calculated closing stock, the real closing stock counted on site, and the difference. Opening stock is last month's real closing stock if one was entered. |
| **Files** | all | Folders of images (JPG, PNG, WEBP, GIF), PDFs and Word documents, up to 15 MB each. |
| **Payable / Receivable** | all | Money we owe and money owed to us, per person, with a running balance. See [docs/LEDGER.md](docs/LEDGER.md). |
| **Users** | super admin | Add users, reset passwords, delete. |
| **Settings** | super admin | Download, restore and store backups remotely. See [docs/BACKUP.md](docs/BACKUP.md). |

## Data model

MongoDB, one collection per model in `backend/models/`.

| Model | Holds |
|---|---|
| `User` | username, bcrypt password, name, role, `mustChangePassword` |
| `Material` | name (unique), buyingPrice, sellingPrice, unit |
| `Supplier`, `Customer` | name, phone |
| `Transaction` (purchase), `Sale` | line items (material, name, weight, rate, total), supplier or customer, grandTotal, yard, status, approvedBy, rejectedBy, recordedAt |
| `Expense`, `Income` | description, amount, tags, yard, status, approvedBy, rejectedBy, recordedAt |
| `Tag`, `IncomeTag` | name, colour. A tag still in use cannot be deleted. |
| `Employee` | name |
| `SalaryRecord` | employee, date, **days**, amount, yard, status, approvedBy, rejectedBy. Older entries also keep the start time, end time and hours they were entered with. |
| `ClosingStock` | material name, month, year, the counted value |
| `Party`, `LedgerEntry` | the Payable and Receivable directories and their entries |
| `Folder`, `File` | the Files tab; the files themselves are in `backend/uploads/` |

Line items keep a copy of the material's name, so renaming a material does not rewrite
history. Stock groups by that name, which means a renamed material shows as two rows.

## API

Every route is under `/api` and needs a signed-in user, except signing in itself.
"Super admin" marks routes that refuse anyone else.

```
POST   /auth/login                      sign in (throttled after repeated failures)
POST   /auth/change-password

GET    /materials | /suppliers | /customers | /employees
POST   /materials | /suppliers | /customers | /employees
PUT    /materials/:id | /suppliers/:id | /customers/:id
DELETE /materials/:id | /suppliers/:id | /customers/:id | /employees/:id     super admin

# The same set for each of: /transactions  /sales  /expenses  /incomes  /salary-records
GET    /<records>                       /salary-records also takes employee, month+year, date, status
POST   /<records>
PATCH  /<records>/:id/approve           super admin; also restores a rejected record
PATCH  /<records>/approve-many          super admin; { ids }, at most 500, only pending ones move
PATCH  /<records>/:id/reject            super admin
DELETE /<records>/:id                   super admin

GET    /tags | /income-tags
POST   /tags | /income-tags
DELETE /tags/:id | /income-tags/:id     super admin; refused while the tag is in use

GET    /closing-stock?month=&year=
POST   /closing-stock                   super admin

GET    /files?folder=|search=   POST /files   GET /files/:id/content   PATCH /files/:id   DELETE /files/:id
GET    /folders   POST /folders   PATCH /folders/:id   DELETE /folders/:id   (only when empty)

GET    /parties?ledger=   ...           see docs/LEDGER.md
GET    /users ...  /backup ...          super admin; see docs/AUTH.md and docs/BACKUP.md
```

## History

The brief this started from:

1. Materials can be added, removed and priced.
2. When buying, tap a material and enter its weight; the price is calculated but can be
   changed.
3. One transaction can hold many items.
4. A supplier can be named on a purchase, but does not have to be.
5. Suppliers have a name and phone number.
6. A separate Expenses tab: an optional description, an amount, and a tag that can be created
   or picked.
7. Two hardcoded users: a super admin, and a normal admin who can add records but not delete
   them.

React, Express and MongoDB were chosen for a start, with a move to PostgreSQL to be
considered once the design settled. That move has not happened. The users are no longer
hardcoded; everything since — sales, P/L, stock, salaries, files, the ledgers, approval,
backups — grew from use.
