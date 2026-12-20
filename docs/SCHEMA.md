# Схема базы данных

```mermaid
erDiagram
  Accounts ||--o{ Maps : owns
  Maps ||--o{ Nodes : contains
  Maps ||--o{ Links : contains
  Nodes ||--o{ Links : endpoint_A
  Nodes ||--o{ Links : endpoint_B
  Accounts {
    text Id PK
    text Login UK
    text Hash
  }
  Maps {
    text Id PK
    text OwnerId FK
    text Name
    text Description
    bigint Created
    bigint Updated
  }
  Nodes {
    text Id PK
    text MapId FK
    text Name
    text Kind
    text Ip
    text Description
    double X
    double Y
  }
  Links {
    text Id PK
    text MapId FK
    text A FK
    text B FK
    text Kind
    text Label
    text Description
  }
```

Идентификаторы — UUID из 32 шестнадцатеричных знаков. Метки времени хранятся в миллисекундах Unix UTC. Пустая строка обозначает незаполненные IP, подпись и описание.

У каждого пользователя может быть несколько карт. Устройство принадлежит одной карте. Внешние ключи `(MapId,A)` и `(MapId,B)` указывают на уникальную пару `Nodes(MapId,Id)`. Это исключает ссылки на чужие карты и отсутствующие узлы. Сервер упорядочивает идентификаторы концов перед записью. Ограничения `A < B` и `UNIQUE(MapId,A,B)` отсекают петли и дубли. БД каскадно удаляет зависимые записи. Команда удаления карты выполняется в явной транзакции. При удалении узла изменения метки времени карты и удаление фиксируются одной операцией SaveChanges EF Core.

Миграция [Initial](../Migrations/Initial.cs) содержит полный DDL. SQL общий для SQLite и PostgreSQL. При сравнении идентификаторов используется побайтовая сортировка соответствующей СУБД.
