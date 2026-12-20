using Microsoft.EntityFrameworkCore;
using System.Net;
using System.Net.Sockets;

namespace NetworkMap;

public class Account
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public required string Login { get; set; }
    public string Hash { get; set; } = "";
}

public class Diagram
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public required string OwnerId { get; set; }
    public string Name { get; set; } = "";
    public string Description { get; set; } = "";
    public long Created { get; set; } = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    public long Updated { get; set; } = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    public List<Device> Nodes { get; } = [];
    public List<Cable> Links { get; } = [];
}

public class Device
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public required string MapId { get; set; }
    public string Name { get; set; } = "";
    public string Kind { get; set; } = "";
    public string Ip { get; set; } = "";
    public string Description { get; set; } = "";
    public double X { get; set; }
    public double Y { get; set; }
}

public class Cable
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public required string MapId { get; set; }
    public string A { get; set; } = "";
    public string B { get; set; } = "";
    public string Kind { get; set; } = "";
    public string Label { get; set; } = "";
    public string Description { get; set; } = "";
}

public class MapsDb(DbContextOptions<MapsDb> options) : DbContext(options)
{
    public DbSet<Account> Accounts => Set<Account>();
    public DbSet<Diagram> Maps => Set<Diagram>();
    public DbSet<Device> Nodes => Set<Device>();
    public DbSet<Cable> Links => Set<Cable>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<Account>().HasIndex(x => x.Login).IsUnique();
        var m = b.Entity<Diagram>();
        m.HasOne<Account>().WithMany().HasForeignKey(x => x.OwnerId).OnDelete(DeleteBehavior.Cascade);
        m.HasMany(x => x.Nodes).WithOne().HasForeignKey(x => x.MapId).OnDelete(DeleteBehavior.Cascade);
        m.HasMany(x => x.Links).WithOne().HasForeignKey(x => x.MapId).OnDelete(DeleteBehavior.Cascade);
        b.Entity<Device>().HasAlternateKey(x => new { x.MapId, x.Id });
        var c = b.Entity<Cable>();
        c.HasIndex(x => new { x.MapId, x.A, x.B }).IsUnique();
        c.HasOne<Device>().WithMany().HasForeignKey(x => new { x.MapId, x.A })
            .HasPrincipalKey(x => new { x.MapId, x.Id }).OnDelete(DeleteBehavior.Cascade);
        c.HasOne<Device>().WithMany().HasForeignKey(x => new { x.MapId, x.B })
            .HasPrincipalKey(x => new { x.MapId, x.Id }).OnDelete(DeleteBehavior.Cascade);
    }
}

public record Credentials(string? Login, string? Password);
public record MapInput(string? Name, string? Description);
public record NodeInput(string? Name, string? Kind, string? Ip, string? Description, double? X, double? Y);
public record LinkInput(string? A, string? B, string? Kind, string? Label, string? Description);
public record Position(double? X, double? Y);

public static class Rules
{
    public static string? Check(string? name, string? description)
    {
        if (string.IsNullOrWhiteSpace(name) || name.Trim().Length > 100)
            return "Введите название длиной от 1 до 100 символов.";
        return description?.Length > 2000 ? "Описание не должно превышать 2000 символов." : null;
    }
    public static bool Finite(double? v) => v.HasValue && double.IsFinite(v.Value);
    public static bool ValidIp(string ip)
    {
        if (ip == "") return true;
        if (ip.IndexOfAny(['%', '[', ']']) >= 0 || !IPAddress.TryParse(ip, out var address)) return false;
        if (address.AddressFamily == AddressFamily.InterNetworkV6 && !ip.Contains('.')) return true;
        var parts = ip[(ip.LastIndexOf(':')+1)..].Split('.');
        return parts.Length == 4 && parts.All(p => p.Length is >= 1 and <= 3 &&
            (p.Length == 1 || p[0] != '0') && p.All(char.IsAsciiDigit) && byte.TryParse(p, out _));
    }
}
