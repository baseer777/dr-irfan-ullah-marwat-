# Security Specification — Dr. Irfan Ullah Marwat Pediatric Clinic

## 1. Data Invariants
1. **Parent Data Isolation**: A parent (`request.auth.uid`) can ONLY read, list, create, or update their own `users/{uid}`, `children/{childId}` (`parentUid == request.auth.uid`), `appointments/{appointmentId}` (`parentUid == request.auth.uid`), `payments/{paymentId}` (`parentUid == request.auth.uid`), and read their own children's `prescriptions/{prescriptionId}`.
2. **No Self-Assigned Roles**: Users cannot modify or create `admins/{uid}` unless they are already verified Admin (`baseergull9@gmail.com` with `email_verified == true` or existing admin doc).
3. **Payment Verification Integrity**: Parents can create `payments` with `status in ['pending', 'proof_uploaded']` ONLY. A parent can NEVER mark a payment as `'verified'`, `'rejected'`, or `'refunded'`. Only verified Staff (`admin` or `receptionist`) can verify payments.
4. **Prescription Integrity**: Parents can NEVER create, edit, or delete `prescriptions`. Only Clinical Staff (`admin` or `doctor`) can issue prescriptions.
5. **Double-Booking Prevention**: `appointmentSlots/{slotKey}` uses deterministic `YYYY-MM-DD_HH-MM` document IDs; `allow create` requires `!exists` on that key and atomic `existsAfter` / valid `parentUid == request.auth.uid`.
6. **Testimonial Moderation**: Public queries on `testimonials` only return `approved == true`. Parents can submit with `approved == false` only.
7. **PII Isolation**: `clinicSettings` and `appointmentSlots` contain zero patient PII.

## 2. Dirty Dozen Attack Vectors (Must All Yield PERMISSION_DENIED)
1. **Privilege Escalation on `admins`**: Parent writes `/admins/{uid}` with `{ role: 'admin' }`. -> DENIED (`isAdmin()` required).
2. **Unverified Admin Email Spoof**: User with `email == 'baseergull9@gmail.com'` and `email_verified == false` reads `/appointments`. -> DENIED (`email_verified == true` enforced).
3. **Cross-Parent Child Read**: Parent A queries `/children` with `where('parentUid', '==', parentB)`. -> DENIED (`resource.data.parentUid == request.auth.uid` enforced in `allow list` and `allow get`).
4. **Self-Verified Payment Creation**: Parent creates `/payments/pay1` with `status: 'verified'`. -> DENIED (`status in ['pending', 'proof_uploaded']`).
5. **Self-Verified Payment Update**: Parent updates `/payments/pay1` changing `status` from `'proof_uploaded'` to `'verified'`. -> DENIED.
6. **Parent Issuing Prescription**: Parent creates `/prescriptions/rx1`. -> DENIED (`isClinicalStaff()` required).
7. **Parent Modifying Doctor Clinical Notes**: Parent updates `doctorNotes` on `/children/c1`. -> DENIED (parent update `affectedKeys` excludes `doctorNotes`).
8. **Shadow Field Injection**: Parent creates `/appointments/a1` with extra ghost field `isVipBypass: true`. -> DENIED (`keys().hasOnly(...)` enforced).
9. **ID Poisoning**: User creates `/appointments/<2KB_junk_id>`. -> DENIED (`isValidId` `<= 128` + regex).
10. **Auto-Approved Testimonial**: Parent submits `/testimonials/t1` with `approved: true`. -> DENIED (`approved == false` enforced on create).
11. **Unauthenticated PII Scraping**: Anonymous user reads `/users/u1` or `/appointments/a1`. -> DENIED.
12. **Audit Log Tampering**: Receptionist deletes `/auditLogs/log1`. -> DENIED (`allow update, delete: if false` on `auditLogs`).
