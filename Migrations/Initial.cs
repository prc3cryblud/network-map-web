using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace NetworkMap.Migrations;

[DbContext(typeof(MapsDb))]
[Migration("20261215000100_Initial")]
public class Initial : Migration
{
    protected override void Up(MigrationBuilder migration)
    {
        // IDs are lower-case hex. Use a bytewise comparison for canonical pairs.
        var collation = ActiveProvider!.Contains("Npgsql") ? "COLLATE \"C\"" : "COLLATE BINARY";
        migration.Sql($$"""
            CREATE TABLE "Accounts" (
                "Id" text PRIMARY KEY NOT NULL, "Login" text NOT NULL UNIQUE, "Hash" text NOT NULL
            );
            CREATE TABLE "Maps" (
                "Id" text PRIMARY KEY NOT NULL,
                "OwnerId" text NOT NULL REFERENCES "Accounts"("Id") ON DELETE CASCADE,
                "Name" text NOT NULL CHECK(length(trim("Name")) BETWEEN 1 AND 100),
                "Description" text NOT NULL CHECK(length("Description") <= 2000),
                "Created" bigint NOT NULL, "Updated" bigint NOT NULL
            );
            CREATE INDEX "Maps_owner" ON "Maps"("OwnerId", "Updated");
            CREATE TABLE "Nodes" (
                "Id" text PRIMARY KEY NOT NULL,
                "MapId" text NOT NULL REFERENCES "Maps"("Id") ON DELETE CASCADE,
                "Name" text NOT NULL CHECK(length(trim("Name")) BETWEEN 1 AND 100),
                "Description" text NOT NULL CHECK(length("Description") <= 2000),
                "Kind" text NOT NULL CHECK("Kind" IN ('pc','server','router','switch','other')),
                "Ip" text NOT NULL,
                "X" double precision NOT NULL CHECK("X" BETWEEN -1.7976931348623157e308 AND 1.7976931348623157e308),
                "Y" double precision NOT NULL CHECK("Y" BETWEEN -1.7976931348623157e308 AND 1.7976931348623157e308),
                UNIQUE ("MapId", "Id")
            );
            CREATE TABLE "Links" (
                "Id" text PRIMARY KEY NOT NULL,
                "MapId" text NOT NULL REFERENCES "Maps"("Id") ON DELETE CASCADE,
                "A" text NOT NULL, "B" text NOT NULL,
                "Kind" text NOT NULL CHECK("Kind" IN ('wired','wifi','other')),
                "Label" text NOT NULL CHECK(length("Label") <= 100),
                "Description" text NOT NULL CHECK(length("Description") <= 2000),
                CHECK ("A" {{collation}} < "B"),
                UNIQUE ("MapId", "A", "B"),
                FOREIGN KEY ("MapId", "A") REFERENCES "Nodes"("MapId", "Id") ON DELETE CASCADE,
                FOREIGN KEY ("MapId", "B") REFERENCES "Nodes"("MapId", "Id") ON DELETE CASCADE
            );
            CREATE INDEX "Links_b" ON "Links"("MapId","B");
            """);
    }
    protected override void Down(MigrationBuilder migration) =>
        migration.Sql("""DROP TABLE "Links"; DROP TABLE "Nodes"; DROP TABLE "Maps"; DROP TABLE "Accounts";""");
}
