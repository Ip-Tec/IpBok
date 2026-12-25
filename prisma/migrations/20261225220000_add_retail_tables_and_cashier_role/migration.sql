-- AlterTable
ALTER TABLE `Membership` MODIFY `role` ENUM('OWNER', 'AGENT', 'MANAGER', 'ACCOUNTANT', 'AUDITOR', 'FINANCE_OFFICER', 'SUPERADMIN', 'SUPPORT', 'CASHIER') NOT NULL;

-- AlterTable
ALTER TABLE `User` MODIFY `role` ENUM('OWNER', 'AGENT', 'MANAGER', 'ACCOUNTANT', 'AUDITOR', 'FINANCE_OFFICER', 'SUPERADMIN', 'SUPPORT', 'CASHIER') NOT NULL DEFAULT 'AGENT';

-- CreateTable
CREATE TABLE `RetailProduct` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `description` TEXT NULL,
    `sku` VARCHAR(191) NULL,
    `costPrice` DOUBLE NOT NULL DEFAULT 0,
    `sellingPrice` DOUBLE NULL,
    `minPrice` DOUBLE NULL,
    `maxPrice` DOUBLE NULL,
    `stockQuantity` INTEGER NOT NULL DEFAULT 0,
    `businessId` VARCHAR(191) NOT NULL,
    `categoryId` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `RetailProduct_sku_key`(`sku`),
    INDEX `RetailProduct_businessId_idx`(`businessId`),
    INDEX `RetailProduct_categoryId_idx`(`categoryId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `RetailCategory` (
    `id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `businessId` VARCHAR(191) NOT NULL,

    INDEX `RetailCategory_businessId_idx`(`businessId`),
    UNIQUE INDEX `RetailCategory_businessId_name_key`(`businessId`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `RetailSale` (
    `id` VARCHAR(191) NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `price` DOUBLE NOT NULL,
    `totalAmount` DOUBLE NOT NULL,
    `profit` DOUBLE NOT NULL,
    `businessId` VARCHAR(191) NOT NULL,
    `date` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `recordedById` VARCHAR(191) NOT NULL,

    INDEX `RetailSale_businessId_idx`(`businessId`),
    INDEX `RetailSale_productId_idx`(`productId`),
    INDEX `RetailSale_date_idx`(`date`),
    INDEX `RetailSale_recordedById_idx`(`recordedById`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `RetailProduct` ADD CONSTRAINT `RetailProduct_businessId_fkey` FOREIGN KEY (`businessId`) REFERENCES `Business`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `RetailProduct` ADD CONSTRAINT `RetailProduct_categoryId_fkey` FOREIGN KEY (`categoryId`) REFERENCES `RetailCategory`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `RetailCategory` ADD CONSTRAINT `RetailCategory_businessId_fkey` FOREIGN KEY (`businessId`) REFERENCES `Business`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `RetailSale` ADD CONSTRAINT `RetailSale_businessId_fkey` FOREIGN KEY (`businessId`) REFERENCES `Business`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `RetailSale` ADD CONSTRAINT `RetailSale_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `RetailProduct`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `RetailSale` ADD CONSTRAINT `RetailSale_recordedById_fkey` FOREIGN KEY (`recordedById`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

