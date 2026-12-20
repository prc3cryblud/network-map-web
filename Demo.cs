using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace NetworkMap;

public static class Demo
{
    public static async Task Seed(MapsDb db, IPasswordHasher<Account> hasher, string? credentials = null)
    {
        foreach (var login in new[] {"demo", "student"})
        {
            if (await db.Accounts.AnyAsync(x => x.Login == login)) continue;
            var password = Environment.GetEnvironmentVariable($"MAP_{login.ToUpperInvariant()}_PASSWORD");
            if (password == null && credentials != null)
            {
                Directory.CreateDirectory(credentials);
                var path = Path.Combine(credentials,login);
                if (!File.Exists(path))
                    File.WriteAllText(path,Convert.ToHexString(System.Security.Cryptography.RandomNumberGenerator.GetBytes(12)));
                password = File.ReadAllText(path).Trim();
            }
            if (password == null)
            {
                Console.Write($"Пароль для {login} (от 10 символов): ");
                password = ReadSecret();
            }
            if (password.Length < 10) throw new ArgumentException("Нужно минимум 10 символов.");
            var user = new Account { Login=login };
            user.Hash = hasher.HashPassword(user,password);
            db.Accounts.Add(user);
            db.Maps.Add(Office(user.Id));
            if (login == "demo") db.Maps.Add(Campus(user.Id));
        }
        await db.SaveChangesAsync();
        Console.WriteLine("Демонстрационные данные готовы.");
    }

    private static string ReadSecret()
    {
        if (Console.IsInputRedirected) return Console.ReadLine() ?? "";
        var text = "";
        while (true)
        {
            var key = Console.ReadKey(true);
            if (key.Key == ConsoleKey.Enter) { Console.WriteLine(); return text; }
            if (key.Key == ConsoleKey.Backspace && text.Length > 0) text = text[..^1];
            else if (!char.IsControl(key.KeyChar)) text += key.KeyChar;
        }
    }

    private static Device Add(Diagram m, string name, string kind, int host, int x, int y)
    {
        var node = new Device { MapId=m.Id, Name=name, Kind=kind, Ip=$"10.0.1.{host}", X=x, Y=y };
        m.Nodes.Add(node);
        return node;
    }

    private static void Join(Diagram m, Device first, Device second, string label="", string kind="wired")
    {
        var (a,b) = (first.Id,second.Id);
        if (string.CompareOrdinal(a,b)>0) (a,b)=(b,a);
        m.Links.Add(new Cable { MapId=m.Id, A=a, B=b, Kind=kind, Label=label });
    }

    internal static Diagram Office(string owner)
    {
        var m = new Diagram { OwnerId=owner, Name="Главный офис", Description="Серверная, рабочие места и гостевая сеть" };
        var gw = Add(m,"Шлюз","router",1,0,-184);
        var vpn = Add(m,"VPN-сервер","server",2,-344,-184);
        var ap = Add(m,"Точка Wi-Fi","router",3,344,-184);
        var core = Add(m,"Коммутатор","switch",4,0,0);
        var files = Add(m,"Файловый сервер","server",5,-344,0);
        var laptop = Add(m,"Ноутбук","pc",6,344,0);
        var pc = Add(m,"Бухгалтерия","pc",7,-344,184);
        var print = Add(m,"Принтер","other",8,0,184);
        var desk = Add(m,"Ресепшен","pc",9,344,184);
        Join(m,vpn,gw,"VPN","other");
        Join(m,gw,ap,"LAN");
        Join(m,gw,core,"1 Гбит/с");
        Join(m,ap,laptop,"5 ГГц","wifi");
        Join(m,files,core,"NAS");
        Join(m,core,pc);
        Join(m,core,print);
        Join(m,core,desk);
        return m;
    }

    internal static Diagram Campus(string owner)
    {
        var m = new Diagram { OwnerId=owner, Name="Кампус", Description="Демонстрационная схема на 100 устройств и 150 связей",
            Updated=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()-1 };
        string[] types = ["router","switch","server","pc","pc","other"];
        // 90 horizontal edges, plus 60 vertical edges distributed over 9 rows.
        int vertical = 0;
        for (int i=0; i<100; i++)
        {
            var d = Add(m,$"Узел {i+1:000}",types[i%types.Length],i+1,(i%10-5)*280,(i/10-5)*145);
            if (i%10 != 0) Join(m,m.Nodes[i-1],d);
            if (i >= 10 && i%10%3 != 2 && vertical < 60)
            {
                Join(m,m.Nodes[i-10],d,"",i%2 == 0 ? "wifi" : "wired");
                vertical++;
            }
        }
        return m;
    }
}
