using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using System.Security.Claims;
using System.Text.Json.Serialization;
using NetworkMap;

var builder = WebApplication.CreateBuilder(args);
var pg = builder.Configuration.GetConnectionString("Postgres");
var classroom = builder.Configuration.GetValue<bool>("Classroom");
var secretPath = builder.Configuration["DatabasePasswordFile"];
if (!string.IsNullOrEmpty(secretPath))
{
    var cs = new Npgsql.NpgsqlConnectionStringBuilder(pg);
    cs.Password = File.ReadAllText(secretPath).Trim();
    pg = cs.ConnectionString;
}
// The classroom volume preserves the guest cookie across restarts.
if (classroom)
{
    builder.Services.AddDataProtection().SetApplicationName("NetworkMap")
        .PersistKeysToFileSystem(Directory.CreateDirectory("data/keys"));
}
else builder.Services.AddDataProtection().UseEphemeralDataProtectionProvider();
Directory.CreateDirectory("data");
builder.Services.AddDbContext<MapsDb>(options =>
{
    if (!string.IsNullOrWhiteSpace(pg)) options.UseNpgsql(pg);
    else options.UseSqlite(builder.Configuration.GetConnectionString("Sqlite"));
});
builder.Services.ConfigureHttpJsonOptions(o => o.SerializerOptions.NumberHandling = JsonNumberHandling.Strict);
builder.Services.AddScoped<IPasswordHasher<Account>, PasswordHasher<Account>>();
builder.Services.Configure<PasswordHasherOptions>(o => o.IterationCount = 210000);
builder.Services.AddAuthentication("session").AddCookie("session", o =>
{
    o.Cookie.Name = "topology.session";
    o.Cookie.SameSite = SameSiteMode.Strict;
    o.Cookie.HttpOnly = true;
    o.ExpireTimeSpan = TimeSpan.FromHours(8);
    o.Events = new CookieAuthenticationEvents {
        OnRedirectToLogin = ctx => { ctx.Response.StatusCode = 401; return Task.CompletedTask; },
        OnRedirectToAccessDenied = ctx => { ctx.Response.StatusCode = 403; return Task.CompletedTask; }
    };
});
builder.Services.AddAuthorization();
builder.Services.AddAntiforgery(o => { o.HeaderName = "X-CSRF"; o.Cookie.Name = "topology.csrf"; });
var app = builder.Build();
using (var scope = app.Services.CreateScope())
{
    var db = scope.ServiceProvider.GetRequiredService<MapsDb>();
    await db.Database.MigrateAsync();
    if (args.Contains("--migrate")) return;
    if (classroom && !args.Contains("--seed"))
    {
        await Demo.Seed(db, scope.ServiceProvider.GetRequiredService<IPasswordHasher<Account>>(),
            builder.Configuration["ClassroomCredentialsDirectory"] ?? "data/accounts");
    }
    if (args.Contains("--seed"))
    {
        await Demo.Seed(db, scope.ServiceProvider.GetRequiredService<IPasswordHasher<Account>>());
        return;
    }
}

app.Use(async (ctx, next) =>
{
    ctx.Response.Headers["Content-Security-Policy"] = "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
    ctx.Response.Headers["X-Content-Type-Options"] = "nosniff";
    if (ctx.Request.Path.StartsWithSegments("/api")) ctx.Response.Headers.CacheControl = "no-cache, no-store";
    try { await next(); }
    catch (DbUpdateException ex)
    {
        app.Logger.LogWarning("Save failed: {Type}", ex.InnerException?.GetType().Name);
        ctx.Response.StatusCode = 409;
        await ctx.Response.WriteAsJsonAsync(new {error = "Изменения не сохранены. Проверьте данные и повторите попытку."});
    }
});
app.UseDefaultFiles();
app.UseStaticFiles();
app.UseAuthentication();
app.UseAuthorization();
app.Use(async (ctx, next) =>
{
    if (ctx.Request.Path.StartsWithSegments("/api") && !HttpMethods.IsGet(ctx.Request.Method)
        && !await ctx.RequestServices.GetRequiredService<IAntiforgery>().IsRequestValidAsync(ctx))
    {
        ctx.Response.StatusCode = 403;
        await ctx.Response.WriteAsJsonAsync(new {error = "Обновите страницу для подтверждения сеанса."});
        return;
    }
    await next();
});

app.MapGet("/api/session", (HttpContext ctx, IAntiforgery csrf) =>
    new {classroom, login = ctx.User.Identity?.Name, token = csrf.GetAndStoreTokens(ctx).RequestToken});
app.MapGet("/health", async (MapsDb db) =>
    await db.Database.CanConnectAsync() ? Results.Ok(new {status="ready", database=db.Database.IsNpgsql() ? "PostgreSQL" : "SQLite"}) : Results.StatusCode(503));

if (classroom)
{
    app.MapPost("/api/guest", async (MapsDb db, HttpContext ctx) =>
    {
        var protector = ctx.RequestServices.GetRequiredService<IDataProtectionProvider>()
            .CreateProtector("NetworkMap.Guest");
        Account? guest = null;
        if (ctx.Request.Cookies.TryGetValue("topology.guest",out var cookie))
        {
            try
            {
                var id = protector.Unprotect(cookie);
                guest = await db.Accounts.SingleOrDefaultAsync(a => a.Id == id && a.Login.StartsWith("guest-"));
            }
            catch (System.Security.Cryptography.CryptographicException) { }
        }
        if (guest == null)
        {
            guest = new Account { Login = "guest-" + Guid.NewGuid().ToString("N") };
            db.Accounts.Add(guest);
            db.Maps.Add(Demo.Campus(guest.Id));
            db.Maps.Add(Demo.Office(guest.Id));
            await db.SaveChangesAsync();
        }
        ctx.Response.Cookies.Append("topology.guest", protector.Protect(guest.Id), new CookieOptions {
            HttpOnly=true, SameSite=SameSiteMode.Strict, Secure=ctx.Request.IsHttps,
            MaxAge=TimeSpan.FromDays(30), Path="/api/guest"
        });
        var identity = new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, guest.Id),
            new Claim(ClaimTypes.Name, "Гость")], "session");
        await ctx.SignInAsync("session", new ClaimsPrincipal(identity));
        return Results.NoContent();
    });
}
app.MapPost("/api/login", async (Credentials form, MapsDb db, IPasswordHasher<Account> hasher, HttpContext ctx) =>
{
    var account = await db.Accounts.SingleOrDefaultAsync(x => x.Login == (form.Login ?? "").Trim());
    if (account == null || account.Login.StartsWith("guest-") || string.IsNullOrEmpty(form.Password) ||
        hasher.VerifyHashedPassword(account, account.Hash, form.Password) == PasswordVerificationResult.Failed)
        return Error("Неверный логин или пароль.");
    var identity = new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, account.Id),
        new Claim(ClaimTypes.Name, account.Login)], "session");
    await ctx.SignInAsync("session", new ClaimsPrincipal(identity));
    return Results.NoContent();
});
app.MapPost("/api/logout", async (HttpContext ctx) =>
{
    await ctx.SignOutAsync("session");
    return Results.NoContent();
}).RequireAuthorization();

var maps = app.MapGroup("/api/maps").RequireAuthorization();
maps.MapGet("", (MapsDb db, ClaimsPrincipal user) => Owned(db,user)
    .OrderByDescending(m => m.Updated)
    .Select(m => new {m.Id, m.Name, m.Description, m.Created, m.Updated, count=m.Nodes.Count}).ToListAsync());
maps.MapPost("", async (MapInput input, MapsDb db, ClaimsPrincipal user) =>
{
    var map = new Diagram {OwnerId = Owner(user)};
    if (Rules.Check(input.Name,input.Description) is string message) return Error(message);
    map.Name = input.Name!.Trim();
    map.Description = input.Description ?? "";
    db.Maps.Add(map);
    return await Save(db,map,map);
});

var item = maps.MapGroup("/{mapId}");
// Resolve the map once under the current identity before any child lookup.
item.AddEndpointFilter(async (context, next) =>
{
    var ctx = context.HttpContext;
    var db = ctx.RequestServices.GetRequiredService<MapsDb>();
    var id = ctx.Request.RouteValues["mapId"]?.ToString();
    var map = await Owned(db,ctx.User).SingleOrDefaultAsync(m => m.Id == id);
    if (map is null) return Results.NotFound();
    ctx.Items["map"] = map;
    return await next(context);
});
item.MapGet("", async (MapsDb db, HttpContext ctx) =>
{
    var map = Current(ctx);
    await db.Entry(map).Collection(m => m.Nodes).LoadAsync();
    await db.Entry(map).Collection(m => m.Links).LoadAsync();
    return Results.Ok(map);
});
item.MapPut("", async (MapInput input, MapsDb db, HttpContext ctx) =>
{
    if (Rules.Check(input.Name,input.Description) is string message) return Error(message);
    var map = Current(ctx);
    map.Name = input.Name!.Trim();
    map.Description = input.Description ?? "";
    return await Save(db,map,map);
});
item.MapDelete("", async (MapsDb db, HttpContext ctx) =>
{
    await using var tx = await db.Database.BeginTransactionAsync();
    db.Maps.Remove(Current(ctx));
    await db.SaveChangesAsync();
    await tx.CommitAsync();
    return Results.NoContent();
});

item.MapPost("/nodes", (NodeInput input, MapsDb db, HttpContext ctx) => WriteNode(input,db,Current(ctx),null));
item.MapPut("/nodes/{id}", (string id, NodeInput input, MapsDb db, HttpContext ctx) => WriteNode(input,db,Current(ctx),id));
item.MapPut("/nodes/{id}/position", async (string id, Position input, MapsDb db, HttpContext ctx) =>
{
    var map = Current(ctx);
    var node = await db.Nodes.SingleOrDefaultAsync(n => n.MapId == map.Id && n.Id == id);
    if (node == null) return Results.NotFound();
    if (!Rules.Finite(input.X) || !Rules.Finite(input.Y)) return Error("Проверьте координаты.");
    node.X = input.X!.Value;
    node.Y = input.Y!.Value;
    return await Save(db,map,node);
});
item.MapPost("/links", (LinkInput input, MapsDb db, HttpContext ctx) => WriteLink(input,db,Current(ctx),null));
item.MapPut("/links/{id}", (string id, LinkInput input, MapsDb db, HttpContext ctx) => WriteLink(input,db,Current(ctx),id));
item.MapDelete("/nodes/{id}", async (string id, MapsDb db, HttpContext ctx) =>
{
    var map = Current(ctx);
    var node = await db.Nodes.SingleOrDefaultAsync(n => n.MapId == map.Id && n.Id == id);
    if (node == null) return Results.NotFound();
    db.Nodes.Remove(node);
    return await Save(db,map);
});
item.MapDelete("/links/{id}", async (string id, MapsDb db, HttpContext ctx) =>
{
    var map = Current(ctx);
    var link = await db.Links.SingleOrDefaultAsync(n => n.MapId == map.Id && n.Id == id);
    if (link == null) return Results.NotFound();
    db.Links.Remove(link);
    return await Save(db,map);
});
if (args.Contains("--open"))
{
    app.Lifetime.ApplicationStarted.Register(() =>
    {
        const string url = "http://127.0.0.1:5186/";
        try { System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(url) { UseShellExecute = true }); }
        catch { Console.WriteLine($"Откройте {url} в браузере."); }
    });
}
app.Run();

static string Owner(ClaimsPrincipal user) => user.FindFirstValue(ClaimTypes.NameIdentifier)!;
static IQueryable<Diagram> Owned(MapsDb db, ClaimsPrincipal user)
{
    var ownerId = Owner(user);
    return db.Maps.Where(m => m.OwnerId == ownerId);
}
static Diagram Current(HttpContext ctx) => (Diagram)ctx.Items["map"]!;
static IResult Error(string message) => Results.BadRequest(new {error=message});

static async Task<IResult> Save(MapsDb db, Diagram map, object? result = null)
{
    map.Updated = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    await db.SaveChangesAsync(); // EF wraps multiple statements in one transaction
    return result is null ? Results.NoContent() : Results.Ok(result);
}

static async Task<IResult> WriteNode(NodeInput input, MapsDb db, Diagram map, string? id)
{
    var node = id == null ? new Device { MapId=map.Id } :
        await db.Nodes.SingleOrDefaultAsync(n => n.MapId == map.Id && n.Id == id);
    if (node == null) return Results.NotFound();
    if (Rules.Check(input.Name,input.Description) is string message) return Error(message);
    if (input.Kind is not ("pc" or "server" or "router" or "switch" or "other")) return Error("Укажите тип устройства.");
    if (!Rules.Finite(input.X) || !Rules.Finite(input.Y)) return Error("Укажите числовые координаты X и Y.");
    var ip = input.Ip?.Trim() ?? "";
    if (!Rules.ValidIp(ip)) return Error("Проверьте IP-адрес. Допустим IPv4 или IPv6.");
    node.Name = input.Name!.Trim();
    node.Kind = input.Kind;
    node.Description = input.Description ?? "";
    node.Ip = ip;
    node.X = input.X!.Value;
    node.Y = input.Y!.Value;
    if (id == null) db.Nodes.Add(node);
    return await Save(db,map,node);
}

static async Task<IResult> WriteLink(LinkInput input, MapsDb db, Diagram map, string? id)
{
    var link = id == null ? new Cable { MapId=map.Id } :
        await db.Links.SingleOrDefaultAsync(l => l.MapId == map.Id && l.Id == id);
    if (link == null) return Results.NotFound();
    if (input.Kind is not ("wired" or "wifi" or "other")) return Error("Укажите тип соединения.");
    if (input.Label?.Length > 100 || input.Description?.Length > 2000) return Error("Слишком длинная подпись или описание.");
    var (a,b) = (input.A,input.B);
    if (a == b || a == null || b == null) return Error("Выберите два разных узла.");
    if (string.CompareOrdinal(a,b) > 0) (a,b) = (b,a);
    if (await db.Nodes.CountAsync(n => n.MapId == map.Id && (n.Id == a || n.Id == b)) != 2)
        return Error("Оба узла должны быть на этой карте.");
    if (await db.Links.AnyAsync(l => l.MapId == map.Id && l.A == a && l.B == b && l.Id != link.Id))
        return Error("Между этими узлами уже есть связь.");
    link.A = a;
    link.B = b;
    link.Kind = input.Kind;
    link.Description = input.Description ?? "";
    link.Label = input.Label ?? "";
    if (id == null) db.Links.Add(link);
    return await Save(db,map,link);
}
