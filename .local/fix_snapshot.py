import re

with open('D:/DogruAdres/packages/api/src/modules/dogruadres-access/migrations/.snapshot-dogruadres-access.json', 'r', encoding='utf-8') as f:
    content = f.read()

# Fix first conflict: remove WHERE deleted_at IS NULL from unique index
old1 = '''          "expression": "CREATE UNIQUE INDEX IF NOT EXISTS \\"IDX_da_person_appearance_person_id\\" ON \\"da_person_appearance\\" (\\"person_id\\") WHERE deleted_at IS NULL"
<<<<<<< HEAD
          "expression": "CREATE UNIQUE INDEX IF NOT EXISTS \\"IDX_da_person_appearance_person_id\\" ON \\"da_person_appearance\\" (\\"person_id\\") WHERE deleted_at IS NULL"
=======
          "expression": "CREATE UNIQUE INDEX IF NOT EXISTS \\"IDX_da_person_appearance_person_id\\" ON \\"da_person_appearance\\" (\\"person_id\\")"
>>>>>>> origin/complete-user-management-module-d13'''
new1 = '''          "expression": "CREATE UNIQUE INDEX IF NOT EXISTS \\"IDX_da_person_appearance_person_id\\" ON \\"da_person_appearance\\" (\\"person_id\\")"'''

content = content.replace(old1, new1)

# Fix second conflict: add navigation_country_check
old2 = '''          "expression": "theme_mode in ('system','light','dark')"
<<<<<<< HEAD
=======
        },
        {
          "constraintName": "da_person_appearance_navigation_country_check",
          "expression": "navigation_country ~ '^[A-Z]{2}$'"
>>>>>>> origin/complete-user-management-module-d13'''
new2 = '''          "expression": "theme_mode in ('system','light','dark')"
        },
        {
          "constraintName": "da_person_appearance_navigation_country_check",
          "expression": "navigation_country ~ '^[A-Z]{2}$'"
'''

content = content.replace(old2, new2)

with open('D:/DogruAdres/packages/api/src/modules/dogruadres-access/migrations/.snapshot-dogruadres-access.json', 'w', encoding='utf-8') as f:
    f.write(content)

print('Done')