const { initPool } = require("../db/oracle");

const connectDB = async () => {
  try {
    await initPool();
    console.log("Oracle pool ready");
  } catch (err) {
    console.error("Oracle pool init failed", err);
    process.exit(1);
  }
};

module.exports = connectDB;
