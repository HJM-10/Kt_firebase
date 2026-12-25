ALTER TABLE BookingSlot ADD COLUMN reservedForId INTEGER NULL;
CREATE TABLE SessionRequest (
  id INTEGER NOT NULL AUTO_INCREMENT PRIMARY KEY,
  userId INTEGER NOT NULL,
  venueId INTEGER NOT NULL,
  date DATE NOT NULL,
  startTime VARCHAR(191) NOT NULL,
  endTime VARCHAR(191) NOT NULL,
  status VARCHAR(191) NOT NULL DEFAULT 'PENDING',
  reviewedBy INTEGER NULL,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX SessionRequest_venueId_status_date_idx(venueId, status, date),
  CONSTRAINT SessionRequest_userId_fkey FOREIGN KEY (userId) REFERENCES User(id) ON UPDATE CASCADE,
  CONSTRAINT SessionRequest_venueId_fkey FOREIGN KEY (venueId) REFERENCES Venue(id) ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE ScheduleDecision (
  venueId INTEGER NOT NULL,
  week DATE NOT NULL,
  adminId INTEGER NOT NULL,
  PRIMARY KEY (venueId, week)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
