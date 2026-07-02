ALTER TABLE "User" ADD COLUMN "city" TEXT;
ALTER TABLE "User" ADD COLUMN "district" TEXT;
ALTER TABLE "User" ADD COLUMN "address" TEXT;
ALTER TABLE "User" ADD COLUMN "identityMasked" TEXT;
ALTER TABLE "User" ADD COLUMN "notes" TEXT;
ALTER TABLE "User" ADD COLUMN "clientStatus" TEXT NOT NULL DEFAULT 'active';

ALTER TABLE "Lead" ADD COLUMN "assignedUserId" TEXT;
ALTER TABLE "Lead" ADD COLUMN "convertedClientId" TEXT;
ALTER TABLE "Lead" ADD COLUMN "convertedAppointmentId" TEXT;
ALTER TABLE "Lead" ADD COLUMN "convertedCaseId" TEXT;

ALTER TABLE "Appointment" ADD COLUMN "leadId" TEXT;

ALTER TABLE "ClientCase" ADD COLUMN "leadId" TEXT;
ALTER TABLE "ClientCase" ADD COLUMN "opposingParty" TEXT;
ALTER TABLE "ClientCase" ADD COLUMN "notes" TEXT;
ALTER TABLE "ClientCase" ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "Document" ADD COLUMN "notes" TEXT;
ALTER TABLE "Document" ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "AIConversation" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'open';
ALTER TABLE "AIConversation" ADD COLUMN "internalNote" TEXT;
ALTER TABLE "AIConversation" ADD COLUMN "leadId" TEXT;
ALTER TABLE "AIConversation" ADD COLUMN "appointmentId" TEXT;
