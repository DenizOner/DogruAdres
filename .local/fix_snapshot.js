const fs = require('fs');
const content = fs.readFileSync('D:/DogruAdres/packages/api/src/modules/dogruadres-access/migrations/.snapshot-dogruadres-access.json', 'utf-8');

let result = content.replace(
  '          "expression": "CREATE UNIQUE INDEX IF NOT EXISTS \\"IDX_da_person_appearance_person_id\\" ON \\"da_person_appearance\\" (\\"person_id\\") WHERE deleted_at IS NULL"\\n<<<<<<< HEAD\\n          "expression": "CREATE UNIQUE INDEX IF NOT EXISTS \\"IDX_da_person_appearance_person_id\\" ON \\"da_person_appearance\\" (\\"person_id\\") WHERE deleted_at IS NULL"\\n=======\\n          "expression": "CREATE UNIQUE INDEX IF NOT EXISTS \\"IDX_da_person_appearance_person_id\\" ON \\"da_person_appearance\\" (\\"person_id\\")"\\n>>>>>>> origin/complete-user-management-module-d13',
  '          "expression": "CREATE UNIQUE INDEX IF NOT EXISTS \\"IDX_da_person_appearance_person_id\\" ON \\"da_person_appearance\\" (\\"person_id\\")"'
);

result = result.replace(
  `          "expression": "theme_mode in ('system','light','dark')"\\n<<<<<<< HEAD\\n=======\\n        },
        {
          "constraintName": "da_person_appearance_navigation_country_check",
          "expression": "navigation_country ~ '^[A-Z]{2}$'"
>>>>>>> origin/complete-user-management-module-d13`,
  `          "expression": "theme_mode in ('system','light','dark')"
        },
        {
          "constraintName": "da_person_appearance_navigation_country_check",
          "expression": "navigation_country ~ '^[A-Z]{2}$'"
        }`
);

fs.writeFileSync('D:/DogruAdres/packages/api/src/modules/dogruadres-access/migrations/.snapshot-dogruadres-access.json', result, 'utf-8');
console.log('Done');
