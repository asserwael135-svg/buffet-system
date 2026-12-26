-- Microsoft SQL Server (T-SQL) schema for the Internal Buffet Ordering System.
-- Idempotent: safe to run multiple times against BuffetDB.

IF OBJECT_ID('dbo.buffets', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.buffets (
        id INT IDENTITY(1,1) PRIMARY KEY,
        name NVARCHAR(100) NOT NULL UNIQUE
    );
END;

IF OBJECT_ID('dbo.categories', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.categories (
        id INT IDENTITY(1,1) PRIMARY KEY,
        name NVARCHAR(150) NOT NULL UNIQUE,
        icon NVARCHAR(500) NOT NULL DEFAULT N'🍽️',
        sort_order INT NOT NULL DEFAULT 0,
        created_at DATETIME2 NOT NULL DEFAULT SYSDATETIME()
    );
END;

IF OBJECT_ID('dbo.users', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.users (
        id INT IDENTITY(1,1) PRIMARY KEY,
        fingerprint NVARCHAR(50) NOT NULL UNIQUE,
        name NVARCHAR(150) NOT NULL,
        dept NVARCHAR(150) NOT NULL,
        password_hash NVARCHAR(255) NOT NULL,
        role NVARCHAR(30) NOT NULL CHECK (
            role IN ('super_admin', 'manager', 'admin', 'manager_employee', 'buffet', 'general_employee', 'employee')
        ),
        buffet NVARCHAR(100) NOT NULL,
        must_change_password BIT NOT NULL DEFAULT 0,
        created_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
        updated_at DATETIME2 NOT NULL DEFAULT SYSDATETIME()
    );
END;

-- Migration for existing BuffetDB tables
IF COL_LENGTH('dbo.users', 'must_change_password') IS NULL
BEGIN
    ALTER TABLE dbo.users ADD must_change_password BIT NOT NULL DEFAULT 0;
END;

IF OBJECT_ID('dbo.menu_items', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.menu_items (
        id INT IDENTITY(1,1) PRIMARY KEY,
        category_id INT NOT NULL,
        name NVARCHAR(150) NOT NULL,
        price DECIMAL(10,2) NOT NULL DEFAULT 0 CHECK (price >= 0),
        icon NVARCHAR(500) NOT NULL DEFAULT N'☕',
        has_sugar BIT NOT NULL DEFAULT 1,
        sugar_options NVARCHAR(MAX) NOT NULL DEFAULT N'[]',
        has_milk BIT NOT NULL DEFAULT 1,
        created_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
        CONSTRAINT FK_menu_items_categories FOREIGN KEY (category_id)
            REFERENCES dbo.categories(id)
    );
END;

IF OBJECT_ID('dbo.personal_menu_items', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.personal_menu_items (
        id INT IDENTITY(1,1) PRIMARY KEY,
        user_id INT NOT NULL,
        name NVARCHAR(150) NOT NULL,
        price DECIMAL(10,2) NOT NULL DEFAULT 0 CHECK (price >= 0),
        icon NVARCHAR(500) NOT NULL DEFAULT N'⭐',
        has_sugar BIT NOT NULL DEFAULT 1,
        sugar_options NVARCHAR(MAX) NOT NULL DEFAULT N'[]',
        has_milk BIT NOT NULL DEFAULT 1,
        created_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
        CONSTRAINT FK_personal_menu_users FOREIGN KEY (user_id)
            REFERENCES dbo.users(id) ON DELETE CASCADE
    );
END;

IF OBJECT_ID('dbo.orders', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.orders (
        id INT IDENTITY(1,1) PRIMARY KEY,
        user_id INT NULL,
        employee_fp NVARCHAR(50) NOT NULL,
        employee_name NVARCHAR(150) NOT NULL,
        dept NVARCHAR(150) NOT NULL,
        buffet NVARCHAR(100) NOT NULL,
        manager_buffet NVARCHAR(100) NULL,
        category NVARCHAR(150) NOT NULL,
        item_name NVARCHAR(150) NOT NULL,
        price DECIMAL(10,2) NOT NULL DEFAULT 0 CHECK (price >= 0),
        sugar_val NVARCHAR(80) NOT NULL DEFAULT N'غير متاح',
        milk_val NVARCHAR(80) NOT NULL DEFAULT N'غير متاح',
        details NVARCHAR(400) NOT NULL DEFAULT N'',
        notes NVARCHAR(500) NOT NULL DEFAULT N'',
        status NVARCHAR(40) NOT NULL CHECK (
            status IN (N'قيد الانتظار', N'جاري التحضير', N'جاهز للاستلام', N'تم الاستلام', N'مرفوض')
        ),
        is_guest BIT NOT NULL DEFAULT 0,
        created_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
        executed_at DATETIME2 NULL,
        CONSTRAINT FK_orders_users FOREIGN KEY (user_id)
            REFERENCES dbo.users(id) ON DELETE SET NULL
    );
END;

-- Migration for existing BuffetDB tables
IF COL_LENGTH('dbo.orders', 'executed_at') IS NULL
BEGIN
    ALTER TABLE dbo.orders ADD executed_at DATETIME2 NULL;
END;

IF OBJECT_ID('dbo.sessions', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.sessions (
        token_hash CHAR(64) NOT NULL PRIMARY KEY,
        user_id INT NOT NULL,
        expires_at DATETIME2 NOT NULL,
        created_at DATETIME2 NOT NULL DEFAULT SYSDATETIME(),
        CONSTRAINT FK_sessions_users FOREIGN KEY (user_id)
            REFERENCES dbo.users(id) ON DELETE CASCADE
    );
END;

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_orders_created_at' AND object_id = OBJECT_ID('dbo.orders'))
    CREATE INDEX IX_orders_created_at ON dbo.orders(created_at DESC);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_orders_buffet_status' AND object_id = OBJECT_ID('dbo.orders'))
    CREATE INDEX IX_orders_buffet_status ON dbo.orders(buffet, status);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_orders_employee_fp' AND object_id = OBJECT_ID('dbo.orders'))
    CREATE INDEX IX_orders_employee_fp ON dbo.orders(employee_fp, created_at DESC);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_sessions_expires_at' AND object_id = OBJECT_ID('dbo.sessions'))
    CREATE INDEX IX_sessions_expires_at ON dbo.sessions(expires_at);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_menu_items_category_id' AND object_id = OBJECT_ID('dbo.menu_items'))
    CREATE INDEX IX_menu_items_category_id ON dbo.menu_items(category_id);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_personal_menu_user_id' AND object_id = OBJECT_ID('dbo.personal_menu_items'))
    CREATE INDEX IX_personal_menu_user_id ON dbo.personal_menu_items(user_id);
